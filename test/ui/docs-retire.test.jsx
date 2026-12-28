/**
 * COMPOSE-DOCS-RETIRE-1: the Docs view is retired, the Library room is the wiki. Every way into
 * `docs` (deep link, stored view, settings default) lands on Library > Wiki.
 * The pure mapping rows run everywhere, the App-level rows need the linked wiki package.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { RoomFrame } from '../../src/overview/RoomFrame.jsx';
import {
  ROOMS, VIEW_KEYS, locateView, viewFromQuery, resolveStoredView, resolveDefaultView, migrateNavState,
} from '../../lib/view-keys.js';

const linked = typeof __WIKI_COMPONENTS__ !== 'undefined' && __WIKI_COMPONENTS__;
const ALL_YES = { ops: 'yes', stratum: 'yes', cadence: 'yes', wiki: 'yes' };
const WIKI = { view: 'wiki', fellBackFrom: null };

describe('retired docs key (pure mapping, one row table)', () => {
  it('rows', () => {
    const rows = [
      { entry: '?view=docs deep link', got: viewFromQuery('?view=docs'), want: 'wiki' },
      { entry: 'stored view=docs', got: resolveStoredView('docs', {}), want: WIKI },
      { entry: 'stored view=docs, wiki present', got: resolveStoredView('docs', { wiki: 'yes' }), want: WIKI },
      { entry: 'stored view=docs, wiki absent', got: resolveStoredView('docs', { wiki: 'no' }), want: WIKI },
      { entry: 'settings defaultView=docs', got: resolveDefaultView('docs', VIEW_KEYS, {}), want: WIKI },
      { entry: 'compose:activeTab=docs', got: migrateNavState({ activeTabRaw: 'docs' }).view, want: 'wiki' },
      { entry: 'compose:activeView=docs', got: migrateNavState({ activeViewRaw: 'docs' }).view, want: 'wiki' },
      { entry: 'wiki sits in Library', got: locateView('wiki'), want: { top: 'library', sub: 'wiki' } },
      { entry: 'docs is not a view key', got: VIEW_KEYS.includes('docs'), want: false },
      { entry: 'docs is not a room view', got: ROOMS.some((r) => r.views.includes('docs')), want: false },
      { entry: 'docs has no highlight', got: locateView('docs'), want: null },
    ];
    for (const r of rows) expect(r.got, r.entry).toEqual(r.want);
  });
});

describe('Library sub-row has no Docs tab', () => {
  afterEach(cleanup);
  it('rows', () => {
    const rows = [
      { view: 'wiki', subs: ['wiki', 'journal'] },
      { view: 'journal', subs: ['wiki', 'journal'] },
    ];
    for (const r of rows) {
      cleanup();
      render(<RoomFrame activeView={r.view} availability={ALL_YES} shell={{}} />);
      const ids = screen.getAllByRole('tab').map((t) => t.getAttribute('data-testid'));
      expect(ids, r.view).toEqual(r.subs.map((s) => `sub-tab-${s}`));
      expect(screen.queryByTestId('sub-tab-docs'), r.view).toBeNull();
    }
  });

  it('a retired activeView names no room and shows no view selector', () => {
    render(<RoomFrame activeView="docs" availability={ALL_YES} shell={{}} />);
    expect(screen.getByTestId('room-name').textContent).toBe('');
    expect(screen.queryAllByRole('tab')).toEqual([]);
  });
});

function mockFetch() {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes('/api/wiki/available')) {
      return { ok: true, status: 200, json: async () => ({ available: true, workspace: 'wiki-eng', frameBase: 'http://127.0.0.1:1' }), text: async () => '' };
    }
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  });
}

async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  return render(<App />);
}

const roomName = () => screen.queryByTestId('room-name')?.textContent ?? null;

describe.skipIf(!linked)('App: every way into docs lands on Library > Wiki', () => {
  beforeEach(async () => {
    localStorage.clear();
    window.history.pushState({}, '', '/');
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    useVisionStore.setState({ items: [], uiCommand: null });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  async function expectLibraryWiki(label) {
    // The suite names the app directly. Both Library tabs must remain reachable.
    await waitFor(() => expect(roomName(), label).toBe('Wiki'));
    expect(screen.getByTestId('overview-nav-wiki').getAttribute('aria-current'), label).toBe('location');
    expect(screen.getByTestId('sub-tab-journal').getAttribute('aria-selected'), label).toBe('false');
    const sub = await screen.findByTestId('sub-tab-wiki');
    expect(sub.getAttribute('aria-selected'), label).toBe('true');
    expect(screen.queryByTestId('sub-tab-docs'), label).toBeNull();
    expect(screen.queryByText(/View not found/i), label).toBeNull();
  }

  it('?view=docs and stored view=docs (one row table)', async () => {
    const rows = [
      { entry: '?view=docs', setup: () => window.history.pushState({}, '', '/?view=docs') },
      { entry: 'stored compose:activeView=docs', setup: () => sessionStorage.setItem('compose:activeView', 'docs') },
    ];
    for (const r of rows) {
      cleanup(); localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
      r.setup();
      mockFetch();
      await renderApp();
      await expectLibraryWiki(r.entry);
    }

    // The visionUI command path is gone (COMP-UI-AUDIT-FIXES-1 row 14: nothing sends it since cc07cd7b).
  }, 90000);
});
