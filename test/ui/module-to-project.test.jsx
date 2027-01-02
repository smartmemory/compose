/**
 * COMP-ROOM-ROADMAP G9 (acceptance A03-F2, row 035): from a module, choosing its project brings the cockpit back to the
 * project: the switch first, the graph after it. A refused switch opens no graph. Every other pick stays a plain read.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';

const { default: ProjectsHome, ProjectTree } = await import('../../src/components/vision/ProjectsHome.jsx');
const { default: ProjectSwitchPopover } = await import('../../src/components/ProjectSwitchPopover.jsx');
const { default: FleetProjectsSection } = await import('../../src/components/vision/FleetProjectsSection.jsx');
const { closeProjectGraph, resetFleetProjects } = await import('../../src/lib/fleetProjects.js');

const MODEL = {
  configured: true, laneIndex: {}, unassigned: [], errors: [],
  projects: [
    { name: 'suite', label: 'Suite', root: '/r/suite', hasStore: true, errors: [], lanes: [{ id: 'main', label: 'main', opsLane: 'main', module: null }],
      modules: [{ name: 'billing', realpath: '/r/suite/billing', hasStore: true }] },
    { name: 'bare', label: 'Bare', root: '/r/bare', hasStore: false, errors: [], lanes: [], modules: [{ name: 'part', realpath: '/r/bare/part', hasStore: true }] },
  ],
};
const graph = () => new URLSearchParams(window.location.search).get('project');
const stubModel = () => vi.stubGlobal('fetch', vi.fn(async (url) => ({ ok: true, status: 200, json: async () => (String(url) === '/api/projects' ? MODEL : {}) })));
/** What App's handleProjectSwitch does on success: any open graph is closed before it answers true. */
const switchOk = () => vi.fn(async () => { closeProjectGraph(); return true; });

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); resetFleetProjects(); });

describe('choosing the project from one of its modules goes back to the project', () => {
  it('the tree switches first, then opens the graph and reports it', async () => {
    const onSwitch = switchOk();
    const onOpened = vi.fn();
    render(<ProjectTree model={MODEL} projectRoot="/r/suite/billing" onSwitch={onSwitch} onOpened={onOpened} />);
    fireEvent.click(screen.getByTestId('project-tree-open-suite'));
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
    expect(onSwitch.mock.calls).toEqual([['/r/suite']]);
    expect(graph()).toBe('suite');
  });

  it('a refused switch opens no graph', async () => {
    const onSwitch = vi.fn(async () => false);
    const onOpened = vi.fn();
    render(<ProjectTree model={MODEL} projectRoot="/r/suite/billing" onSwitch={onSwitch} onOpened={onOpened} />);
    fireEvent.click(screen.getByTestId('project-tree-open-suite'));
    await onSwitch.mock.results[0].value;
    await Promise.resolve();
    expect(graph()).toBeNull();
    expect(onOpened).not.toHaveBeenCalled();
  });

  it.each([
    ['the project itself is bound', '/r/suite', 'project-tree-open-suite', 'suite'],
    ['a module of another project is bound', '/r/bare/part', 'project-tree-open-suite', 'suite'],
    ['the project has no store of its own to go back to', '/r/bare/part', 'project-tree-open-bare', 'bare'],
    ['a lane is picked, not the project', '/r/suite/billing', 'project-tree-lane-suite-main', 'suite'],
  ])('stays a plain read when %s', (_, projectRoot, id, name) => {
    const onSwitch = switchOk();
    render(<ProjectTree model={MODEL} projectRoot={projectRoot} onSwitch={onSwitch} />);
    fireEvent.click(screen.getByTestId(id));
    expect(onSwitch).not.toHaveBeenCalled();
    expect(graph()).toBe(name);
  });

  it('the project cards on Project home do the same', async () => {
    stubModel();
    const onSwitch = switchOk();
    render(<ProjectsHome projectRoot="/r/suite/billing" onSwitch={onSwitch} />);
    fireEvent.click(await screen.findByTestId('projects-home-open-suite'));
    await waitFor(() => expect(graph()).toBe('suite'));
    expect(onSwitch.mock.calls).toEqual([['/r/suite']]);
  });

  it('the side panel does the same', async () => {
    stubModel();
    const onSwitch = switchOk();
    render(<FleetProjectsSection mode="project" projectRoot="/r/suite/billing" onSwitch={onSwitch} />);
    fireEvent.click(await screen.findByTestId('fleet-project-tree-open-suite'));
    await waitFor(() => expect(graph()).toBe('suite'));
    expect(onSwitch.mock.calls).toEqual([['/r/suite']]);
  });

  it('the header list stays open while the switch is refused and closes once it went back', async () => {
    stubModel();
    const onSwitch = vi.fn(async () => false);
    const pop = (fn) => <ProjectSwitchPopover brand={false} projectName="billing" projectRoot="/r/suite/billing" onSwitch={fn} />;
    const { rerender } = render(pop(onSwitch));
    fireEvent.click(screen.getByTestId('project-btn'));
    fireEvent.click(await screen.findByTestId('project-tree-open-suite'));
    await onSwitch.mock.results[0].value;
    await Promise.resolve();
    expect(screen.getByTestId('project-popover')).toBeTruthy();
    const ok = switchOk();
    rerender(pop(ok));
    fireEvent.click(screen.getByTestId('project-tree-open-suite'));
    await waitFor(() => expect(screen.queryByTestId('project-popover')).toBeNull());
    expect(ok.mock.calls).toEqual([['/r/suite']]);
  });

  const menu = async (projectRoot, onSwitch) => {
    stubModel();
    render(<ProjectSwitchPopover brand={false} projectName="here" projectRoot={projectRoot} onSwitch={onSwitch} />);
    fireEvent.click(screen.getByTestId('project-btn'));
    return screen.findByTestId('project-tree-open-suite');
  };

  it.each([['another project', '/r/other'], ['a module of another project', '/r/bare/part']])('the header list switches to a project picked from %s, without its graph', async (_, from) => {
    const ok = switchOk();
    const row = await menu(from, ok);
    expect(row.title).toBe('Switch to Suite (/r/suite)');
    fireEvent.click(row);
    await waitFor(() => expect(screen.queryByTestId('project-popover')).toBeNull());
    expect(ok.mock.calls).toEqual([['/r/suite']]);
    expect(graph()).toBeNull();
  });

  it('the header list stays open when that switch is refused', async () => {
    const refused = vi.fn(async () => false);
    fireEvent.click(await menu('/r/other', refused));
    await refused.mock.results[0].value;
    await Promise.resolve();
    expect(screen.getByTestId('project-popover')).toBeTruthy();
    expect(graph()).toBeNull();
  });

  it('the header list only reads the bound project and one without a store', async () => {
    const ok = switchOk();
    fireEvent.click(await menu('/r/suite', ok));
    await waitFor(() => expect(graph()).toBe('suite'));
    fireEvent.click(screen.getByTestId('project-btn'));
    fireEvent.click(await screen.findByTestId('project-tree-open-bare'));
    await waitFor(() => expect(graph()).toBe('bare'));
    expect(ok).not.toHaveBeenCalled();
  });

  it('the app gives the cards and the side panel its own switch', () => {
    const app = readFileSync(join(process.cwd(), 'src/App.jsx'), 'utf8');
    expect(app).toMatch(/<ProjectsHome [^>]*projectRoot=\{projectRoot\} onSwitch=\{onRoadmapSwitch\}/);
    expect(app).toMatch(/<FleetProjectsSection[^>]*onSwitch=\{handleProjectSwitch\}/);
  });
});
