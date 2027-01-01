/**
 * COMP-AUDIT-17 slice 2: labelled rooms, the view selector, the focus chip, deep links, stored-state migration.
 * COMP-OVERVIEW-2: the room tabs and both rows under them became one frame (RoomFrame); the rows below keep their answers.
 * Components render with props only (no fetch); the App-level rows reuse the slice-1 harness.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup, within } from '@testing-library/react';
import { RoomFrame, ToolGate } from '../../src/overview/RoomFrame.jsx';
import AllRooms from '../../src/components/first/AllRooms.jsx';
import { DialogProvider } from '../../src/components/ui/DialogProvider.jsx';
import SettingsPanel from '../../src/components/vision/SettingsPanel.jsx';
import { ROOMS } from '../../lib/view-keys.js';

const ALL_YES = { ops: 'yes', stratum: 'yes', cadence: 'yes', wiki: 'yes' };

const frame = (props) => (
  <RoomFrame activeView="graph" availability={ALL_YES} shell={{}} onPage={() => {}} onNavigate={() => {}} onOpenRooms={() => {}} {...props}>body</RoomFrame>
);
const views = () => screen.queryAllByRole('tab').map((t) => t.getAttribute('data-testid').replace('sub-tab-', ''));
const selectedView = () => screen.queryAllByRole('tab').filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.getAttribute('data-testid'));

describe('<RoomFrame> rail (COMP-OVERVIEW-2, was the room tabs)', () => {
  it('every view names its room, with one place current in the rail', () => {
    expect(ROOMS.map((r) => r.label)).toEqual(['Day', 'Projects', 'Research & ideas', 'Roadmap', 'Delivery', 'Review', 'Fleet tools', 'Library']);
    const rows = [
      ...ROOMS.flatMap((r) => r.views.map((view) => ({ view, label: r.label, current: r.key === 'day' ? 'overview-nav-day' : 'overview-room-' + r.key }))),
      { view: 'settings', label: 'Settings', current: 'overview-room-settings' },
    ];
    const direct = {
      process: ['Learning', 'process'], sessions: ['Agent workspace', 'sessions'],
      wiki: ['Wiki', 'wiki'], stratum: ['Stratum', 'stratum'], cadence: ['Cadence', 'cadence'],
    };
    for (const r of rows) {
      render(frame({ activeView: r.view }));
      const destination = direct[r.view];
      expect(screen.getByTestId('room-name').textContent, r.view).toBe(destination?.[0] ?? r.label);
      const current = [...screen.getByTestId('room-rail').querySelectorAll('[aria-current]')].map((e) => e.getAttribute('data-testid'));
      expect(current, r.view).toEqual([destination ? 'overview-nav-' + destination[1] : r.current]);
      cleanup();
    }
  });

  it('opens every room directly, including remembered views, and respects unavailable tools', () => {
    const onNavigate = vi.fn();
    const onOpenRooms = vi.fn();
    render(frame({
      activeView: 'day', onNavigate, onOpenRooms,
      availability: { ...ALL_YES, wiki: 'no' },
      shell: { lastByRoom: { roadmap: 'graph', library: 'wiki' } },
    }));
    const destinations = ['day', 'dashboard', 'ideabox', 'graph', 'design', 'validate', 'sessions', 'journal', 'settings'];
    for (const key of [...ROOMS.map((r) => r.key), 'settings']) {
      fireEvent.click(screen.getByTestId(key === 'day' ? 'overview-nav-day' : 'overview-room-' + key));
    }
    expect(onNavigate.mock.calls.map(([view]) => view)).toEqual(destinations);
    expect(onOpenRooms).not.toHaveBeenCalled();
  });

  it('keeps Settings open while its initial data arrives', () => {
    const { rerender } = render(<SettingsPanel settings={null} />, { wrapper: DialogProvider });
    expect(screen.getByText('Loading settings...')).toBeTruthy();
    rerender(<SettingsPanel settings={{ policies: {} }} />);
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeTruthy();
  });

  it('click rows: a room opens its last view, else its entry view', () => {
    const rows = [
      { room: 'home', props: {}, want: 'dashboard' },
      { room: 'ideas', props: {}, want: 'ideabox' },
      { room: 'review', props: {}, want: 'validate' }, // COMP-UI-GATES-IN-DRAWER-1: Gates left Review
      { room: 'review', props: { lastByRoom: { review: 'decisions' } }, want: 'decisions' },
      { room: 'roadmap', props: {}, want: 'roadmap-map' }, // COMP-USABILITY-S2: Roadmap opens the Map,
      { room: 'roadmap', props: { lastByRoom: { roadmap: 'tree' } }, want: 'tree' }, // else the view last used there
      { room: 'fleet', props: {}, want: 'sessions' },
      { room: 'fleet', props: { lastByRoom: { fleet: 'usage' } }, want: 'usage' },
      { room: 'fleet', props: { availability: { ...ALL_YES, cadence: 'no', stratum: 'no', ops: 'no' } }, want: 'sessions' },
      { room: 'library', props: { availability: { ...ALL_YES, wiki: 'no' } }, want: 'journal' },
      { room: 'settings', props: {}, want: 'settings' },
    ];
    for (const r of rows) {
      const onViewChange = vi.fn();
      render(<AllRooms open onClose={() => {}} availability={ALL_YES} onViewChange={onViewChange} seatsDoc={null} {...r.props} />);
      fireEvent.click(screen.getByTestId('all-rooms-' + r.room));
      expect(onViewChange, r.room).toHaveBeenCalledWith(r.want);
      cleanup();
    }
  });

  it('the Feature chip shows only while focused, and its x clears', () => {
    const onClear = vi.fn();
    const { rerender } = render(frame());
    expect(screen.queryByTestId('focus-chip')).toBeNull();
    rerender(frame({ focus: { code: 'FEAT-1', onClear } }));
    expect(screen.getByTestId('focus-chip').textContent).toMatch(/Feature: FEAT-1/);
    fireEvent.click(screen.getByTestId('focus-chip-clear'));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByTestId('room-name'));
  });
});

describe('<RoomFrame> the one view selector (was the sub-row and the pane switcher)', () => {
  const rows = [
    { view: 'dashboard', views: [] }, { view: 'ideabox', views: [] }, { view: 'settings', views: [] }, { view: 'day', views: [] },
    { view: 'graph', views: ['roadmap-map', 'graph', 'tree'] },
    { view: 'tree', views: ['roadmap-map', 'graph', 'tree'] },
    { view: 'roadmap-map', views: ['roadmap-map', 'graph', 'tree'] },
    { view: 'qa-scope', views: ['validate', 'qa-scope', 'decisions', 'gates', 'design-review'] },
    { view: 'decisions', views: ['validate', 'qa-scope', 'decisions', 'gates', 'design-review'] },
    { view: 'design', views: ['design', 'pipeline', 'pipeline-editor', 'build-history'] },
    { view: 'process', views: ['process', 'cadence', 'ops', 'stratum', 'sessions', 'usage'] },
    { view: 'journal', views: ['wiki', 'journal'] },
    { view: 'journal', av: { ...ALL_YES, wiki: 'no' }, views: [] },
    { view: 'wiki', av: { ...ALL_YES, wiki: 'no' }, views: ['wiki', 'journal'] }, // an absent tool asked for by name stays listed
    { view: 'sessions', av: { ops: 'no', stratum: 'no', cadence: 'no', wiki: 'no' }, views: ['process', 'sessions', 'usage'] },
  ];
  it('rows: the views in order, the open one selected, a click opens that view, never a second row', () => {
    for (const r of rows) {
      const onNavigate = vi.fn();
      render(frame({ activeView: r.view, availability: r.av ?? ALL_YES, onNavigate }));
      expect(views(), r.view).toEqual(r.views);
      expect(screen.queryAllByRole('tablist').length, r.view).toBe(r.views.length ? 1 : 0);
      expect(selectedView(), r.view).toEqual(r.views.length ? ['sub-tab-' + r.view] : []);
      if (r.views.length) {
        const other = r.views.filter((v) => v !== r.view).at(-1);
        fireEvent.click(screen.getByTestId('sub-tab-' + other));
        expect(onNavigate, r.view).toHaveBeenCalledWith(other);
      }
      cleanup();
    }
  });

  it('Roadmap shows Map, Graph and List (Map first, COMP-USABILITY-S2); Build names its four screens in plain words', () => {
    render(frame({ activeView: 'graph' }));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Map', 'Graph', 'List']);
    cleanup();
    render(frame({ activeView: 'pipeline' }));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Design', 'Live build', 'Flow editor', 'Builds']);
  });
});

describe('<RoomFrame> the side panel (was the left sidebar)', () => {
  const tabs = [{ key: 'projects', label: 'Projects', node: 'PROJECTS HERE' }, { key: 'items', label: 'Items', first: true, count: 2, node: 'ITEMS HERE' }];
  const shown = () => screen.queryByTestId('room-panel')?.getAttribute('aria-label') ?? null;
  beforeEach(() => localStorage.clear());

  it('each control opens its own section, the same press closes it, and the choice is kept for the next visit', () => {
    localStorage.setItem('compose:sidebarOpen', 'false');
    render(frame({ tabs }));
    expect(shown()).toBeNull();
    fireEvent.click(screen.getByTestId('panel-projects'));
    expect([shown(), screen.getByTestId('room-panel').textContent.includes('PROJECTS HERE')]).toEqual(['Projects', true]);
    fireEvent.click(screen.getByTestId('panel-items'));
    expect([shown(), screen.getByTestId('panel-items').getAttribute('aria-pressed'), screen.getByTestId('panel-projects').getAttribute('aria-pressed')]).toEqual(['Items', 'true', 'false']);
    cleanup();
    render(frame({ tabs }));
    expect(shown()).toBe('Items');
    fireEvent.click(screen.getByTestId('panel-items'));
    expect(shown()).toBeNull();
    cleanup();
    render(frame({ tabs }));
    expect(shown()).toBeNull();
  });

  it('a phone gets a full-width drawer that leaves the desktop choice alone', () => {
    localStorage.setItem('compose:sidebarOpen', 'true');
    const desktop = window.innerWidth;
    try {
      window.innerWidth = 390;
      render(frame({ tabs }));
      expect(shown()).toBeNull(); // the saved desktop "open" never covers a phone's room
      fireEvent.click(screen.getByTestId('panel-projects'));
      expect([shown(), screen.getByTestId('room-panel').tagName, screen.queryByTestId('panel-resize')]).toEqual(['Projects', 'DIALOG', null]);
      fireEvent.click(screen.getByTestId('panel-close'));
      expect([shown(), localStorage.getItem('compose:sidebarOpen')]).toEqual([null, 'true']);
    } finally { window.innerWidth = desktop; }
  });

  it('its width is set from the keyboard and kept', () => {
    localStorage.setItem('compose:sidebarOpen', 'true');
    render(frame({ tabs }));
    const before = parseInt(screen.getByTestId('room-panel').style.width, 10);
    fireEvent.keyDown(screen.getByTestId('panel-resize'), { key: 'ArrowRight' });
    const after = parseInt(screen.getByTestId('room-panel').style.width, 10);
    expect(after).toBeGreaterThan(before);
    cleanup();
    render(frame({ tabs }));
    expect(parseInt(screen.getByTestId('room-panel').style.width, 10)).toBe(after);
  });
});

describe('optional tools and a project switch say what is happening (COMP-OVERVIEW-2)', () => {
  it('a tool being checked, then missing: named, with a retry and a way back', () => {
    const onRetry = vi.fn(); const onBack = vi.fn();
    const { rerender } = render(<ToolGate view="cadence" state="unknown" onRetry={onRetry} onBack={onBack} />);
    expect(screen.getByRole('status').textContent).toMatch(/^Checking whether .+ is available/);
    rerender(<ToolGate view="cadence" state="no" onRetry={onRetry} onBack={onBack} />);
    expect(screen.getByRole('alert').textContent).toMatch(/is unavailable/);
    expect(screen.getByRole('alert').textContent).toContain('Cadence was not found on the computer where Compose runs');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Monitor' }));
    expect([onRetry.mock.calls.length, onBack.mock.calls.length]).toEqual([1, 1]);
    rerender(<ToolGate view="wiki" state="no" wikiDisabled onRetry={onRetry} onBack={onBack} />);
    expect(screen.getByRole('alert').textContent).toContain('disabled for this workspace');
    rerender(<ToolGate view="wiki" state="no" onRetry={onRetry} onBack={onBack} />);
    expect(screen.getByRole('alert').textContent).not.toContain('disabled for this workspace');
  });
});

// ---------------------------------------------------------------------------
// App level (slice-1 harness): deep links, stored-state migration, focus, invalid commands.
// ---------------------------------------------------------------------------

function mockFetch({ opsPages = null } = {}) {
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes('/api/ops-status/index')) {
      return { ok: true, status: 200, json: async () => ({ pages: opsPages || [] }), text: async () => '' };
    }
    return { ok: true, status: 200, json: async () => ({}), text: async () => '' };
  });
}

async function renderApp() {
  const { default: App } = await import('../../src/App.jsx');
  return render(<App />);
}

/** The room the frame names. */
const roomName = () => screen.queryByTestId('room-name')?.textContent ?? null;
/** The way to any room: All rooms, then its row. */
async function openRoom(key) {
  fireEvent.click(screen.getByTestId('overview-nav-rooms'));
  fireEvent.click(await screen.findByTestId('all-rooms-' + key));
}

describe('App rooms (COMP-AUDIT-17 slice 2)', () => {
  beforeEach(async () => {
    localStorage.clear(); sessionStorage.clear();
    window.history.pushState({}, '', '/');
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    // RIBBON-TOP-1: settings reset too. A row below sets defaultView 'dashboard', which used to equal the default and now overrides Day.
    useVisionStore.setState({ items: [], sessions: [], settings: {} });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  it('fresh load: the first screen with its one search and All rooms, and no room tabs', async () => {
    mockFetch();
    await renderApp();
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
    expect(await screen.findByTestId('overview-find')).toBeTruthy();
    expect(screen.getByTestId('overview-nav-rooms')).toBeTruthy();
    expect(screen.queryByTestId('room-name')).toBeNull(); // no room frame around the Overview
    // COMP-OVERVIEW-1 fix r2 (Astra Q4): the expert actions are folded into More controls, all of them kept
    fireEvent.click(screen.getByTestId('header-overflow-trigger'));
    expect(await screen.findByTestId('new-menu-trigger')).toBeTruthy();
    expect(screen.getByTestId('display-menu-trigger')).toBeTruthy();
  }, 30000);

  it('All rooms opens a room in one step; the room keeps the rail, which is the way back to Overview; Esc returns', async () => {
    mockFetch();
    await renderApp();
    await screen.findByTestId('first-screen');
    fireEvent.click(screen.getByTestId('overview-nav-rooms'));
    fireEvent.click(await screen.findByTestId('all-rooms-day'));
    expect(await screen.findByTestId('day-view')).toBeTruthy();
    expect(roomName()).toBe('Day');
    // the pressed control went with the Overview, so focus goes on from the room's name, and on the way back from the page
    await waitFor(() => expect(document.activeElement?.dataset.testid).toBe('room-name'));
    expect(screen.queryByTestId('pane-switcher')).toBeNull();
    fireEvent.click(screen.getByTestId('overview-nav-home'));
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.dataset.testid).toBe('overview-nav-home'));
    fireEvent.click(screen.getByTestId('overview-nav-rooms'));
    fireEvent.click(await screen.findByTestId('all-rooms-day'));
    await screen.findByTestId('day-view');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(await screen.findByTestId('first-screen')).toBeTruthy();
  }, 30000);

  it('the Overview is kept while a room is open: the same page comes back without a new start', async () => {
    await renderApp();
    await screen.findByTestId('overview-nav-plan');
    await waitFor(() => expect(screen.queryByText(/^Reading what is being worked on/)).toBeNull()); // the first reading is in
    fireEvent.click(screen.getByTestId('overview-nav-plan'));
    await waitFor(() => expect(screen.getByTestId('first-screen').dataset.page).toBe('plan'));
    const kept = screen.getByTestId('first-screen');
    await openRoom('ideas');
    await waitFor(() => expect(roomName()).toBe('Research & ideas'));
    expect(screen.queryByTestId('first-screen')).toBeNull();
    await act(async () => { fireEvent.keyDown(document.body, { key: 'Escape' }); });
    const back = await screen.findByTestId('first-screen');
    expect([back === kept, back.dataset.page]).toEqual([true, 'plan']);
  });

  it('Cmd-K offers the Overview pages (no retired Briefing, Map or Storylines row) and All rooms', async () => {
    mockFetch();
    await renderApp();
    await screen.findByTestId('first-screen');
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); });
    const palette = within(await screen.findByRole('dialog', { name: 'Compose search' }));
    for (const l of ['Monitor', 'Flow', 'Fleet', 'Dependencies', 'Decisions']) expect(palette.getByText(l)).toBeTruthy();
    for (const l of ['Overview: Briefing', 'Overview: Map', 'Overview: Storylines']) expect(screen.queryByText(l)).toBeNull();
    expect((await screen.findAllByText('All rooms')).length).toBeGreaterThanOrEqual(2); // the header button and the palette row
    const input = palette.getByLabelText('Search Compose');
    for (const [term, name] of [['Capacity', 'Fleet'], ['Overview', 'Monitor'], ['Delivery', 'Delivery'], ['Fleet tools', 'Fleet tools'], ['Work', 'Flow']]) {
      fireEvent.change(input, { target: { value: term } });
      expect(palette.getByText(name)).toBeTruthy();
    }
    fireEvent.click(palette.getByText('Flow'));
    await waitFor(() => expect(screen.getByTestId('first-screen').getAttribute('data-page')).toBe('work'));
  }, 30000);

  it('deep links: ?view=process opens Fleet > Process and ?view=design opens Build > Design (one row table)', async () => {
    const rows = [
      { q: '?view=process', top: 'Learning', sub: 'sub-tab-process' },
      { q: '?view=design', top: 'Delivery', sub: 'sub-tab-design' },
    ];
    for (const r of rows) {
      cleanup(); localStorage.clear();
      window.history.pushState({}, '', `/${r.q}`);
      mockFetch();
      await renderApp();
      await waitFor(() => expect(roomName(), r.q).toBe(r.top));
      const sub = await screen.findByTestId(r.sub);
      expect(sub.getAttribute('aria-selected'), r.q).toBe('true');
      expect(screen.queryByText(/View not found/i)).toBeNull();
    }
  }, 60000);

  it('an old flat-tab state migrates: tab key lands in its room, old keys are removed, no "View not found"', async () => {
    localStorage.setItem('compose:mainTabs', JSON.stringify(['tree', 'graph', 'bogus']));
    localStorage.setItem('compose:activeTab', 'validate');
    mockFetch();
    // a settings defaultView must not override the migrated stored view (the old tab key counts as a stored view)
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    useVisionStore.setState({ settings: { ui: { defaultView: 'dashboard' } } });
    await renderApp();
    await waitFor(() => expect(roomName()).toBe('Review'));
    await new Promise((r) => setTimeout(r, 300));
    expect(roomName()).toBe('Review');
    expect(screen.getByTestId('sub-tab-validate').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText(/View not found/i)).toBeNull();
    expect(localStorage.getItem('compose:mainTabs')).toBeNull();
    expect(localStorage.getItem('compose:activeTab')).toBeNull();
  }, 30000);

  it('a stored hidden key (tree) opens Roadmap > List', async () => {
    sessionStorage.setItem('compose:activeView', 'tree');
    mockFetch();
    await renderApp();
    await waitFor(() => expect(roomName()).toBe('Roadmap'));
    expect(screen.getByTestId('sub-tab-tree').getAttribute('aria-selected')).toBe('true');
  }, 30000);

  it('every track the Items panel offers finds its items, one named by its type included', async () => {
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    const item = (id, more) => ({ id, title: id, type: 'feature', phase: 'planning', status: 'planned', ...more });
    useVisionStore.setState({ items: [item('LOOSE-1'), item('GROUPED-1', { group: 'Alpha' })] });
    window.history.pushState({}, '', '/?view=tree');
    mockFetch();
    await renderApp();
    expect(await screen.findByText('LOOSE-1')).toBeTruthy();
    const track = screen.queryByTestId('items-track') ?? (fireEvent.click(screen.getByTestId('panel-items')), screen.getByTestId('items-track'));
    expect([...track.options].map((o) => o.value)).toEqual(['', 'alpha', 'feature']);
    for (const [value, here, gone] of [['feature', 'LOOSE-1', 'GROUPED-1'], ['alpha', 'GROUPED-1', 'LOOSE-1']]) {
      fireEvent.change(track, { target: { value } });
      await waitFor(() => expect(screen.queryByText(gone), value).toBeNull());
      expect(screen.getByText(here), value).toBeTruthy();
    }
  }, 30000);

  it('clicking a room and a view navigates and re-opens the room on its last view', async () => {
    mockFetch();
    window.history.pushState({}, '', '/?view=day'); // COMP-TABS-ROOMS-1: Day is no longer the landing room
    await renderApp();
    await screen.findByTestId('day-view');
    await openRoom('home');
    await screen.findByTestId('home');
    await openRoom('review');
    await waitFor(() => expect(roomName()).toBe('Review'));
    fireEvent.click(screen.getByTestId('sub-tab-qa-scope')); // not the entry view, so a re-open proves the memory
    await waitFor(() => expect(screen.getByTestId('sub-tab-qa-scope').getAttribute('aria-selected')).toBe('true'));
    await openRoom('home');
    await screen.findByTestId('home');
    await openRoom('review');
    await waitFor(() => expect(screen.getByTestId('sub-tab-qa-scope').getAttribute('aria-selected')).toBe('true'));
  }, 30000);

  it.each(['click', 'Enter'])('opens the matching Compose session from palette %s', async (method) => {
    mockFetch();
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    useVisionStore.setState({ sessions: [
      { id: 's1', status: 'active', featureCode: 'TEST-SESSION', summary: 'Palette audit target' },
      { id: 's2', status: 'completed', featureCode: 'TEST-OTHER', summary: 'Another session' },
    ] });
    window.history.pushState({}, '', '/?view=day'); // COMP-TABS-ROOMS-1: Day is no longer the landing room
    await renderApp();
    await screen.findByTestId('day-view');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const search = screen.getByPlaceholderText('Search items, gates, sessions…');
    fireEvent.change(search, { target: { value: 'Palette audit target' } });
    if (method === 'click') fireEvent.click(screen.getByRole('button', { name: /Palette audit target/ }));
    else fireEvent.keyDown(search, { key: 'Enter' });
    expect(await screen.findByText('Palette audit target')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear session selection' })).toBeTruthy();
    expect(screen.queryByText('Another session')).toBeNull();
    expect(roomName()).toBe('Agent workspace');
  }, 30000);

  // COMP-V2-ACCEPTANCE-FIXES-1 A14 P1: `gates` is the read-only history of decided approvals in Review (waiting ones are
  // still decided in the alert drawer only, COMP-UI-GATES-IN-DRAWER-1).
  it('a stored gates view opens the decided approvals in Review', async () => {
    sessionStorage.setItem('compose:activeView', 'gates');
    mockFetch();
    await renderApp();
    await screen.findByTestId('approvals-history');
    expect(roomName()).toBe('Review');
    expect(screen.getByTestId('sub-tab-gates').getAttribute('aria-selected')).toBe('true');
    expect(screen.queryByText(/View not found/i)).toBeNull();
  }, 30000);

  // The two uiCommand tests went with the visionUI handler (COMP-UI-AUDIT-FIXES-1 row 14):
  // nothing has sent visionUI since cc07cd7b deleted POST /api/vision/ui.

  it('focus: a stored code that resolves shows the chip; x clears it and the storage key', async () => {
    localStorage.setItem('compose:focusedFeature', 'FEAT-1');
    mockFetch();
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    window.history.pushState({}, '', '/?view=day'); // COMP-TABS-ROOMS-1: Day is no longer the landing room
    await renderApp();
    await act(async () => { useVisionStore.setState({ items: [{ id: 'f1', type: 'feature', title: 'One', status: 'planned', featureCode: 'FEAT-1' }] }); });
    expect((await screen.findByTestId('focus-chip')).textContent).toMatch(/Feature: FEAT-1/);
    fireEvent.click(screen.getByTestId('focus-chip-clear'));
    await waitFor(() => expect(screen.queryByTestId('focus-chip')).toBeNull());
    expect(localStorage.getItem('compose:focusedFeature')).toBeNull();
  }, 30000);

  it('focus: a stored code that no longer resolves is cleared once items load, with a warning', async () => {
    localStorage.setItem('compose:focusedFeature', 'GONE-9');
    mockFetch();
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    window.history.pushState({}, '', '/?view=day'); // COMP-TABS-ROOMS-1: Day is no longer the landing room
    await renderApp();
    expect(screen.getByTestId('focus-chip').textContent).toMatch(/GONE-9/); // kept until items can be judged
    await act(async () => { useVisionStore.setState({ items: [{ id: 'f1', type: 'feature', title: 'One', status: 'planned', featureCode: 'FEAT-1' }] }); });
    await waitFor(() => expect(screen.queryByTestId('focus-chip')).toBeNull());
    expect(localStorage.getItem('compose:focusedFeature')).toBeNull();
    expect(console.warn.mock.calls.some((c) => String(c[0]).includes('GONE-9'))).toBe(true);
  }, 30000);
});
