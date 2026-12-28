/**
 * overview-shell.test.jsx — COMP-OVERVIEW-1 plan section 3: one shell on the Overview. The cockpit header, its sub-rows,
 * the project rail and its toggle are gone on `view=first`; the Overview's own rail and header carry the project switch,
 * the one search (the shell's command palette, the one Cmd-K handler), the alerts, Launch / New / Display, All rooms and
 * Day. The palette finds the Overview's efforts and steps by name or ID and opens them in its drawer; Escape returns
 * focus to the search button. fetch is mocked: no network, no live store.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const piece = (id, name, state) => ({ id, name, state, line: { text: name + ' line', cites: [] }, story: null, today: { unit: id } });
const EFFORTS = {
  asOf: '2026-12-15T05:00:00Z', since: null, sources: { ledger: { ok: true } }, opening: { text: '', cites: [] },
  waiting: [], edges: [], done: [], doneNote: '', parked: [], seats: { line: '', bars: [] },
  efforts: [{
    id: 'wave:W1', kind: 'wave', name: 'Release 2.0.28', state: 'held', line: { text: 'core is held', cites: [] },
    vis: null, beats: [], next: null, updatedAt: '2026-12-15T04:00:00Z',
    pieces: [piece('UNIT-HELD', 'Core landing', 'held'), piece('UNIT-NEXT', 'Docs flip', 'next')],
  }],
};

function mockFetch() {
  global.fetch = vi.fn(async (url) => {
    const u = String(url);
    if (u.includes('/api/efforts')) return ok(EFFORTS);
    if (u.includes('/api/ops-status/index')) return ok({ pages: [] });
    return ok({});
  });
}

async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  render(<App />);
  // the reading has arrived when the Overview's rail is drawn
  await screen.findByTestId('overview-nav-work', {}, { timeout: 10000 });
}

async function search(words) {
  const find = screen.getByTestId('overview-find');
  find.focus();
  fireEvent.click(find);
  const input = await screen.findByPlaceholderText(/Search items/);
  fireEvent.change(input, { target: { value: words } });
  return { find, input };
}

describe('COMP-OVERVIEW-1 one shell on the Overview', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch();
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, '', '/'); });

  it('drops the cockpit bar, sub-rows, project rail and toggle; keeps one search and every shell action', async () => {
    await renderApp();
    const rows = [
      { name: 'no sidebar toggle', got: screen.queryByLabelText('Toggle sidebar'), want: null },
      { name: 'no old first bar', got: screen.queryByTestId('first-bar'), want: null },
      { name: 'no header room tabs', got: screen.queryByTestId('header-tabs'), want: null },
      { name: 'no status strip row', got: screen.queryByTestId('header-status-strip'), want: null },
      { name: 'no breadcrumb', got: screen.queryByTestId('room-breadcrumb'), want: null },
      { name: 'no project sub-row', got: screen.queryByTestId('project-sub-tabs'), want: null },
      { name: 'one visible search', got: screen.getAllByTestId('overview-find').length, want: 1 },
      { name: 'no second search box', got: screen.queryAllByRole('textbox').length, want: 0 },
    ];
    for (const r of rows) expect(r.got, r.name).toEqual(r.want);
    for (const id of ['overview-nav-rooms', 'overview-nav-day']) {
      expect(screen.getByTestId(id), id).toBeTruthy();
    }
    // fix r2 (Astra Q4): every expert action is kept, folded into More controls; navigation is not in there
    const header = screen.getByTestId('overview-find').closest('header');
    expect(within(header).getByTestId('header-controls-collapsed')).toBeTruthy();
    expect(within(header).queryByTestId('header-run-label')).toBeNull();
    fireEvent.click(within(header).getByTestId('header-overflow-trigger'));
    const panel = await screen.findByTestId('header-overflow-panel');
    for (const id of ['new-menu-trigger', 'display-menu-trigger', 'launch-popover-toggle']) {
      expect(within(panel).getByTestId(id), id).toBeTruthy();
    }
    expect(within(panel).queryByTestId('overview-nav-rooms')).toBeNull();
    expect(within(panel).queryByTestId('overview-nav-day')).toBeNull();
  }, 30000);

  it('home header: project, search, refresh, a whole readable time, one labelled Status; alerts counted once, in Attention', async () => {
    await renderApp();
    const header = screen.getByTestId('overview-find').closest('header');
    expect(within(header).getByLabelText('Refresh data')).toBeTruthy();
    expect(within(header).getByTestId('overview-stamp').textContent).toMatch(/^Read (\d{1,2} \w{3} )?\d{2}:\d{2}$/);
    const status = within(header).getByTestId('header-status');
    expect(status.textContent).toMatch(/^Status/);
    // agent and fleet detail are behind the control, not loose in the header
    expect(within(header).queryByTestId('header-agent-status')).toBeNull();
    fireEvent.click(status);
    expect(within(await screen.findByTestId('header-status-panel')).getByTestId('header-agent-status').textContent).toMatch(/Compose agent/);
    // home: no alert chip in the header; Attention's one count opens the tray
    expect(within(header).queryByTestId('notify-chip')).toBeNull();
    expect(screen.getAllByTestId('overview-alerts').length).toBe(1);
    fireEvent.click(screen.getByTestId('overview-alerts'));
    expect(await screen.findByTestId('notify-tray')).toBeTruthy();
  }, 30000);

  it('alert access is kept off home: the header carries the alert chip on other Overview pages', async () => {
    await renderApp();
    fireEvent.click(screen.getByTestId('overview-nav-work'));
    const header = screen.getByTestId('overview-find').closest('header');
    await waitFor(() => expect(within(header).getByTestId('notify-chip')).toBeTruthy());
    expect(screen.queryByTestId('overview-alerts')).toBeNull();
  }, 30000);

  it('the one search finds a step by ID and an effort by name, opens each in the drawer, and Escape returns focus', async () => {
    await renderApp();
    // a step by its ID, picked with the mouse
    await search('UNIT-NEXT');
    fireEvent.click(await screen.findByTestId('palette-work-UNIT-NEXT'));
    let drawer = await screen.findByTestId('overview-drawer');
    expect(within(drawer).getAllByText(/Docs flip/).length).toBeGreaterThan(0);
    fireEvent.click(within(drawer).getByLabelText('Close'));
    await waitFor(() => expect(screen.queryByTestId('overview-drawer')).toBeNull());
    // an effort by its name, picked with the keyboard (the Work row is the first selectable one)
    const { input } = await search('release 2.0.28');
    await screen.findByTestId('palette-work-wave:W1');
    fireEvent.keyDown(input, { key: 'Enter' });
    drawer = await screen.findByTestId('overview-drawer');
    expect(within(drawer).getAllByText(/Release 2\.0\.28/).length).toBeGreaterThan(0);
    fireEvent.click(within(drawer).getByLabelText('Close'));
    await waitFor(() => expect(screen.queryByTestId('overview-drawer')).toBeNull());
    // Escape closes the palette and returns focus to the search button
    const { find, input: again } = await search('nothing');
    fireEvent.keyDown(again, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByPlaceholderText(/Search items/)).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(find));
  }, 30000);

  it('Cmd-K opens the same palette (one handler), and rooms stay findable in it', async () => {
    await renderApp();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    const input = await screen.findByPlaceholderText(/Search items/);
    fireEvent.change(input, { target: { value: 'All rooms' } });
    expect(await screen.findByText('All rooms', { selector: '.text-sm' })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    await waitFor(() => expect(screen.queryByPlaceholderText(/Search items/)).toBeNull());
  }, 30000);
  it('fix r2 (correction 6): a refused project switch is said on the Overview home, and can be dismissed', async () => {
    const base = global.fetch;
    global.fetch = vi.fn(async (url, opts) => {
      if (String(url).includes('/api/project/switch')) return ok({ ok: false, error: 'not a compose project' });
      return base(url, opts);
    });
    await renderApp();
    fireEvent.click(screen.getByTestId('project-btn'));
    const input = await screen.findByTestId('project-input');
    fireEvent.change(input, { target: { value: '/work/beta' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    const note = await screen.findByTestId('overview-switch-refused');
    expect(note.getAttribute('role')).toBe('alert');
    expect(note.textContent).toMatch(/Project not switched: refused by the server: not a compose project/);
    fireEvent.click(within(note).getByRole('button'));
    expect(screen.queryByTestId('overview-switch-refused')).toBeNull();
  });
});
