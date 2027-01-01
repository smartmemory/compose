/**
 * projects-tab.test.jsx — COMP-COCKPIT-PROJECTS-TAB-1: the project rooms, their view selector and the project selector
 * (COMP-OVERVIEW-2 put all of them in one frame).
 * One row table per behaviour. App rows render the whole shell; selector rows render the real popover with the roots mocked.
 */
import '../helpers/idle-socket.js'; // first: the store connects when it is loaded
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, act } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
import { wsFetch } from '../../src/lib/wsFetch.js';
import ProjectSwitchPopover from '../../src/components/ProjectSwitchPopover.jsx';
import { resetFleetProjects } from '../../src/lib/fleetProjects.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body, text: async () => '' });
const ROOTS = { forge: { root: '/p/forge', hasCompose: true }, cadence: { root: '/p/cadence', hasCompose: true }, trader: { root: null, hasCompose: false } };

function stubFetch() {
  wsFetch.mockImplementation(async (url) => {
    if (String(url).startsWith('/api/fleet/roots')) return ok({ roots: ROOTS });
    if (String(url) === '/api/project') return ok({ name: 'compose', targetRoot: '/p/forge' });
    return ok({});
  });
  global.fetch = vi.fn(async () => ok({}));
}

describe('Projects tab (COMP-COCKPIT-PROJECTS-TAB-1)', () => {
  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear(); window.history.pushState({}, '', '/');
    wsFetch.mockReset(); resetFleetProjects();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.pushState({}, '', '/'); });

  it('each project room: its name, its views in one selector, and the project in the header', async () => {
    stubFetch(); // the vision store fetches on import
    const { default: App } = await import('../../src/App.jsx');
    const rows = [
      { view: 'dashboard', room: 'home', label: 'Projects' },
      { view: 'ideabox', room: 'ideas', label: 'Research & ideas' },
      { view: 'tree', room: 'roadmap', label: 'Roadmap', views: ['roadmap-map', 'graph', 'tree'] },
      { view: 'pipeline', room: 'build', label: 'Delivery', views: ['design', 'pipeline', 'pipeline-editor', 'build-history'] },
      { view: 'validate', room: 'review', label: 'Review', views: ['validate', 'qa-scope', 'decisions', 'gates', 'design-review'] },
    ];
    for (const r of rows) {
      cleanup(); localStorage.clear(); sessionStorage.clear(); resetFleetProjects();
      window.history.pushState({}, '', `/?view=${r.view}`);
      stubFetch();
      render(<App />);
      await waitFor(() => expect(screen.getByTestId('project-btn').textContent, r.view).toMatch(/compose/));
      expect(screen.getByTestId('room-name').textContent, r.view).toBe(r.label);
      expect(screen.queryByTestId('sub-tabs'), r.view).toBeNull();
      expect(screen.queryByTestId('sub-tab-' + r.view)?.getAttribute('aria-selected'), r.view).toBe(r.views ? 'true' : undefined);
      const switcher = screen.queryByTestId('pane-switcher');
      expect(switcher ? [...switcher.querySelectorAll('[role="tab"]')].map((t) => t.dataset.testid.replace('sub-tab-', '')) : undefined, r.view).toEqual(r.views);
    }
  }, 120000);

  it('Day, Fleet and Library show none of the old rows and keep the project selector in the header', async () => {
    stubFetch(); // the vision store fetches on import
    const { default: App } = await import('../../src/App.jsx');
    for (const view of ['day', 'process', 'wiki']) {
      cleanup(); localStorage.clear(); sessionStorage.clear();
      window.history.pushState({}, '', `/?view=${view}`);
      stubFetch();
      render(<App />);
      expect(await screen.findByTestId('project-btn'), view).toBeTruthy();
      expect(screen.queryByTestId('project-sub-tabs'), view).toBeNull();
      expect(screen.queryByTestId('project-chip'), view).toBeNull();
      expect(screen.queryByTestId('room-breadcrumb'), view).toBeNull();
    }
  }, 60000);

  it('a project switch shows neither project until the new records are in; a refusal brings the old one back', async () => {
    let answer; let workspace = 'forge';
    stubFetch(); // the vision store fetches on import
    const { default: App } = await import('../../src/App.jsx');
    const { WorkspaceProvider } = await import('../../src/contexts/WorkspaceContext.jsx');
    const { useVisionStore } = await import('../../src/components/vision/useVisionStore.js');
    wsFetch.mockImplementation(async (url) => {
      if (String(url).startsWith('/api/fleet/roots')) return ok({ roots: ROOTS });
      if (String(url) === '/api/project') return ok({ name: 'compose', targetRoot: '/p/forge' });
      if (String(url).startsWith('/api/workspace')) return ok({ id: workspace, root: '/p/' + workspace }); // read through wsFetch since bf494fd2
      if (String(url) === '/api/project/switch') return new Promise((r) => { answer = (body) => r(ok(body)); });
      return ok({});
    });
    const pick = async () => {
      if (!screen.queryByTestId('project-popover')) fireEvent.click(screen.getByTestId('project-btn')); // a refusal leaves the list open
      fireEvent.click(await screen.findByTestId('project-row-cadence'));
      expect((await screen.findByTestId('workspace-loading')).textContent).toMatch(/Opening cadence/);
      await waitFor(() => expect(answer).toBeTruthy());
    };
    window.history.pushState({}, '', '/?view=tree&block=OLD-1');
    render(<WorkspaceProvider><App /></WorkspaceProvider>);
    await waitFor(() => expect(screen.getByTestId('project-btn').textContent).toMatch(/compose/));
    act(() => useVisionStore.setState({ snapshotWorkspace: 'forge', items: [{ id: 'i1', type: 'feature', title: 'Old project record', status: 'planned', phase: 'build' }] }));
    const visible = (text) => screen.queryAllByText(text).filter((e) => !e.closest('[style*="display: none"]')).length;
    await waitFor(() => expect(visible(/Old project record/)).toBeGreaterThan(0));

    await pick();
    expect(visible(/Old project record/), 'asking').toBe(0);
    const shortcut = () => fireEvent.keyDown(window, { key: 'k', metaKey: true });
    shortcut();
    expect(screen.queryByLabelText('Search Compose')).toBeNull();
    shortcut();
    await act(async () => { answer({ ok: false, error: 'busy' }); });
    await waitFor(() => expect(screen.queryByTestId('workspace-loading')).toBeNull());
    expect(visible(/Old project record/), 'refused').toBeGreaterThan(0);
    expect(screen.getByTestId('project-btn').textContent).toMatch(/compose/);

    answer = null; workspace = 'cadence';
    await pick();
    await act(async () => { answer({ ok: true, name: 'cadence', targetRoot: '/p/cadence' }); });
    expect(screen.getByTestId('workspace-loading'), 'the old records are still loaded').toBeTruthy();
    expect(visible(/Old project record/), 'loading').toBe(0);
    shortcut();
    expect(screen.queryByLabelText('Search Compose')).toBeNull();
    act(() => useVisionStore.setState({ snapshotWorkspace: 'cadence', items: [{ id: 'i2', type: 'feature', title: 'New project record', status: 'planned', phase: 'build' }] }));
    await waitFor(() => expect(screen.queryByTestId('workspace-loading')).toBeNull());
    await waitFor(() => expect(visible(/New project record/)).toBeGreaterThan(0));
    const search = await screen.findByLabelText('Search Compose');
    expect(search.value).toBe('');
    fireEvent.change(search, { target: { value: 'project record' } });
    const palette = search.closest('[role="dialog"]');
    expect(palette.textContent).toContain('New project record');
    expect(palette.textContent).toContain('cadence');
    act(() => useVisionStore.setState({ snapshotWorkspace: 'forge', items: [{ id: 'i2', type: 'feature', title: 'Late project record', status: 'planned' }] }));
    expect(palette.textContent).toContain('Waiting for this project');
    expect(palette.textContent).not.toContain('Late project record');
    act(() => useVisionStore.setState({ snapshotWorkspace: 'cadence', items: [{ id: 'i2', type: 'feature', title: 'New project record', status: 'planned' }] }));
    expect(palette.textContent).toContain('New project record');
    fireEvent.keyDown(search, { key: 'Escape' });
    expect([visible(/Old project record/), screen.getByTestId('project-btn').textContent, window.location.search.includes('OLD-1')]).toEqual([0, 'cadence', false]);
  }, 60000);

  it('selector rows: shows the current project, lists the known ones, a pick calls the switch (mocked) with that root', async () => {
    stubFetch();
    const rows = [
      { name: 'pick another project', pick: 'cadence', want: ['/p/cadence'] },
      { name: 'pick the current project: no switch', pick: 'forge', want: [] },
    ];
    for (const r of rows) {
      cleanup();
      const onSwitch = vi.fn(async () => true);
      render(<ProjectSwitchPopover brand={false} projectName="compose" projectRoot="/p/forge" onSwitch={onSwitch} />);
      expect(screen.getByTestId('project-btn').textContent, r.name).toBe('compose');
      expect(screen.queryByText('Compose'), r.name).toBeNull();
      fireEvent.click(screen.getByTestId('project-btn'));
      await waitFor(() => expect(screen.getAllByTestId(/^project-row-/).map((b) => b.dataset.testid), r.name).toEqual(['project-row-forge', 'project-row-cadence']));
      fireEvent.click(screen.getByTestId(`project-row-${r.pick}`));
      await waitFor(() => expect(screen.queryByTestId('project-popover'), r.name).toBeNull());
      expect(onSwitch.mock.calls.map((c) => c[0]), r.name).toEqual(r.want);
    }
  });

  it('the branded popover (default) lists nothing and fetches no roots', () => {
    stubFetch();
    render(<ProjectSwitchPopover projectName="compose" projectRoot="/p/forge" onSwitch={vi.fn()} />);
    expect(screen.getByText('Compose')).toBeTruthy();
    fireEvent.click(screen.getByTestId('project-btn'));
    expect(screen.queryByTestId('project-list')).toBeNull();
    expect(wsFetch.mock.calls.filter((c) => String(c[0]).startsWith('/api/fleet/roots')).length).toBe(0);
  });
});
