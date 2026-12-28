import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { featureHref } from '../../src/components/vision/ideaLinks.js';
import { Combination } from '../../src/components/roadmap/reader/CombinedRoadmap.jsx';
import { useRoute } from '../../src/components/roadmap/reader/useReader.js';
afterEach(cleanup);

it('opens a child by workspace and record ID and keeps launch actions out of the combined view', () => {
  const rollup = { total: 1, done: 0, blocked: 1, uncertain: 0, unavailable: 0 };
  const family = {
    root: 'parent',
    issues: [{ workspace: 'parent', reason: 'Child status changed' }],
    workspaces: [
      {
        id: 'parent',
        rollup,
        rows: [],
        children: ['child'],
        links: [{ workspace: 'child', code: 'ONE', status: 'BLOCKED', recorded: 'COMPLETE', drift: true }],
      },
      {
        id: 'child',
        rollup,
        children: [],
        links: [],
        rows: [{ id: 'ONE', title: 'Work item', promotedFrom: 'IDEA-7', status: 'BLOCKED', depends_on: [] }],
      },
    ],
  };
  function View() {
    const [route, set] = React.useState({});
    return <Combination family={family} route={route} go={(next) => set({ ...route, ...next })} />;
  }
  render(<View />);
  expect(screen.getByText('Parent says Complete')).toBeTruthy();
  fireEvent.click(screen.getByText(/links to child records/));
  fireEvent.click(screen.getByRole('button', { name: 'child / ONE' }));
  expect(screen.getByText(/IDEA-7/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'IDEA-7' })).toBeNull();
  expect(screen.getByText('ONE · Blocked')).toBeTruthy();
  expect(screen.getByText('Work item')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'nothing' } });
  expect(screen.getByText('Local records · 0')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Launch|Approve|Edit/ })).toBeNull();
});

it('names a copy that is out of date, on the portfolio, in the rows and on the map', async () => {
  const rollup = { total: 1, done: 0, blocked: 0, uncertain: 0, unavailable: 0 };
  const family = { root: 'multi',
    issues: [{ workspace: 'multi', code: 'PL-4', reason: 'Child status changed', recorded: 'COMPLETE', owner: 'desk', status: 'IN_PROGRESS' }],
    workspaces: [{ id: 'multi', rollup, rows: [], children: [], links: [] }] };
  render(<Combination family={family} route={{}} go={() => {}} />);
  expect(screen.getByRole('status').textContent)
    .toBe("One item is out of date here: PL-4 (multi says Complete, its own project desk says In progress). The project's own status counts.");
  const { graphStatus } = await import('../../src/components/roadmap/reader/model.js');
  expect(graphStatus({ status: 'COMPLETE', ownerSays: { workspace: 'desk', status: 'IN_PROGRESS' } })).toBe('Complete · desk says In progress');
  expect(graphStatus({ status: 'COMPLETE' })).toBe('Complete');
  cleanup();
  // the dependency graph of one item
  const { Paths } = await import('../../src/components/roadmap/reader/Paths.jsx');
  const { catalog, dependencyPlan } = await import('../../src/components/roadmap/reader/model.js');
  const index = catalog([
    { id: 'PL-4', title: 'Copy', status: 'COMPLETE', depends_on: [], ownerSays: { workspace: 'desk', status: 'PLANNED' } },
    { id: 'MU-1', title: 'Joint step', status: 'PLANNED', depends_on: ['PL-4'] },
  ]);
  for (const route of [{}, { rows: '1' }]) {
    render(<Paths index={index} route={route} graph={dependencyPlan(index, 'MU-1')} go={() => {}} />);
    expect([...document.querySelectorAll('.rr-status')].map((x) => x.textContent)).toEqual(['Complete · desk says Not started', 'Not started']);
    cleanup();
  }
});

it('names a copy that its own project did not confirm, holds what waits for it and says what to do', async () => {
  const { catalog, dependencyPlan, graphStatus, reviewReason, statusOf } = await import('../../src/components/roadmap/reader/model.js');
  const { shortlistPlan } = await import('../../src/components/roadmap/reader/shortlist.js');
  const { ordering } = await import('../../src/components/roadmap/reader/schedule.js');
  const { UnconfirmedCopies } = await import('../../src/components/roadmap/reader/UnconfirmedCopies.jsx');
  const index = catalog([
    { id: 'PL-4', title: 'Copy', status: 'COMPLETE', depends_on: [],
      ownerSays: { workspace: 'desk', status: 'UNCONFIRMED', reason: 'Open this workspace separately to confirm its identity' } },
    { id: 'MU-1', title: 'Joint step', status: 'PLANNED', depends_on: ['PL-4'] },
    { id: 'MU-2', title: 'Alone', status: 'PLANNED', depends_on: [] },
  ]);
  const [copy, joint, alone] = index.byId.values();
  expect(graphStatus(copy)).toBe('Complete · not confirmed by desk');
  expect(statusOf(copy)).toBe('UNCONFIRMED');
  expect(ordering(index).layers.map(([, rows]) => rows.map((r) => r.id))).toEqual([['MU-2']]);
  expect([copy, joint, alone].map((row) => reviewReason(index, row)))
    .toEqual(['Status not confirmed by desk', 'Waits for PL-4, not confirmed by desk', 'Needs review']);
  expect(dependencyPlan(index, 'MU-1').steps).toBeNull();
  expect(shortlistPlan(index, ['MU-1'], 2).waves).toEqual([]);
  render(<UnconfirmedCopies index={index} />);
  expect(screen.getByRole('status').textContent).toMatch(/One item is not confirmed: PL-4\. It belongs to desk.*Open that project once/s);
  cleanup();
  render(<UnconfirmedCopies index={catalog([{ ...copy, ownerSays: { ...copy.ownerSays, opened: true } }])} />);
  expect(screen.getByRole('status').textContent).toMatch(/record of it is missing.*Check the record in that project/s);
  cleanup();
  render(<UnconfirmedCopies index={catalog([alone])} />);
  expect(screen.queryByRole('status')).toBeNull();
});

it("counts an out-of-date copy by its own project's status in the paths and the waves", async () => {
  const { catalog, dependencyPlan } = await import('../../src/components/roadmap/reader/model.js');
  const { shortlistPlan } = await import('../../src/components/roadmap/reader/shortlist.js');
  const rows = (status, says) => catalog([
    { id: 'PL-4', title: 'Copy', status, depends_on: [], ownerSays: { workspace: 'desk', status: says } },
    { id: 'MU-1', title: 'Joint step', status: 'PLANNED', depends_on: ['PL-4'] },
  ]);
  const open = rows('COMPLETE', 'PLANNED'), finished = rows('PLANNED', 'COMPLETE');
  expect([dependencyPlan(open, 'MU-1').steps, dependencyPlan(finished, 'MU-1').steps]).toEqual([2, 1]);
  expect(shortlistPlan(open, ['PL-4', 'MU-1'], 2).waves.length).toBe(2);
  expect(shortlistPlan(finished, ['PL-4', 'MU-1'], 2).holds.get('PL-4')).toBe('Already complete');
});

it("counts and filters an out-of-date copy by its own project's status in the group, the rows and the start of a unit", async () => {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { catalog } = await import('../../src/components/roadmap/reader/model.js');
  const { ProjectMap } = await import('../../src/components/roadmap/reader/ProjectMap.jsx');
  const { Filters } = await import('../../src/components/roadmap/reader/Records.jsx');
  const { filterRecords } = await import('../../src/components/roadmap/reader/records.js');
  const { EvidenceMatches } = await import('../../src/components/roadmap/reader/EvidenceMatches.jsx');
  const { LaunchControl } = await import('../../src/components/roadmap/reader/LaunchControl.jsx');
  const features = [
    { id: 'PL-4', title: 'Copy', parent: 'g', status: 'PLANNED', depends_on: [], ownerSays: { workspace: 'desk', status: 'COMPLETE' } },
    { id: 'PL-5', title: 'Copy too', parent: 'g', status: 'COMPLETE', depends_on: [], ownerSays: { workspace: 'desk', status: 'BLOCKED' } },
    { id: 'MU-1', title: 'Joint step', parent: 'g', status: 'IN_PROGRESS', depends_on: ['PL-4', 'PL-5'] },
  ];
  const index = catalog(features), data = { blocks: [{ id: 'g', title: 'Group' }], features };
  const page = (view) => { const at = document.createElement('div'); at.innerHTML = renderToStaticMarkup(view); return at; };
  const options = (at, name) => [...at.querySelector('[aria-label="' + name + '"]').options].map((o) => o.value);

  // the map of one group: its counts, its statuses, and the word on a picked item outside the filter
  const map = page(<ProjectMap index={index} data={data} route={{ scale: 'features', group: 'g' }} go={() => {}} />);
  const finished = features.slice(0, 1);
  const closed = page(<ProjectMap index={catalog(finished)} data={{ ...data, features: finished }} route={{ scale: 'features', group: 'g' }} go={() => {}} />);
  expect(closed.textContent).toContain('0 open · 0 in active plan');
  expect(options(map, 'Dependency status')).toEqual(['', 'BLOCKED', 'COMPLETE', 'IN_PROGRESS']);
  // the rows
  const filters = page(<Filters data={data} route={{}} rows={features} go={() => {}} />);
  expect(options(filters, 'Item status')).toEqual(['', 'BLOCKED', 'COMPLETE', 'IN_PROGRESS']);
  expect(filterRecords(features, { status: 'COMPLETE' }).map((r) => r.id)).toEqual(['PL-4']);
  expect(filterRecords(features, { status: 'PLANNED' })).toEqual([]);
  // tasks found by a search follow the status of their item
  const tasks = [{ id: 'T-1', title: 'Print', parent: 'PL-4' }, { id: 'T-2', title: 'Print', parent: 'PL-5' }];
  const found = page(<EvidenceMatches data={{ ...data, tasks }} index={index} route={{ q: 'print', status: 'COMPLETE' }} go={() => {}} />);
  expect([found.textContent.includes('T-1'), found.textContent.includes('T-2')]).toEqual([true, false]);
  // a start waits for what is really open
  const start = page(<LaunchControl row={{ ...index.byId.get('MU-1'), status: 'PLANNED', commitment: 'active' }} data={{ ...data, workspace: 'multi' }} index={index}
    observations={{ rows: [] }} handoffs={{ rows: [] }} go={() => {}} />);
  expect(start.textContent).toMatch(/Waiting for PL-5(?!\d)/);
  expect(start.textContent).not.toContain('PL-4');
});

it('keeps unresolved ownership visible during search and drill-down', () => {
  const root = 'suite';
  const family = {
    root,
    issues: [],
    workspaces: [
      {
        id: root,
        rollup: { total: 0, done: 0, blocked: 0, uncertain: 0, unavailable: 1 },
        children: ['missing'],
        rows: [],
        links: [],
        unclassified: [{ id: 'PLAN-1', status: 'PLANNED', title: 'Offline access', depends_on: [] }],
      },
    ],
  };
  function Browser() {
    const [route, set] = React.useState({});
    return <Combination route={route} family={family} go={(changes) => set({ ...route, ...changes })} />;
  }
  render(<Browser />);
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Offline' } });
  const open = screen.getByRole('button', { name: /PLAN-1/ });
  expect(open.textContent).toContain('Check ownership');
  fireEvent.click(open);
  expect(screen.getByText(/Ownership unresolved/)).toBeTruthy();
  expect(screen.getByText(/excluded from totals/)).toBeTruthy();
});

it('searches each included workspace once, preserves equal codes and follows only the cited child', () => {
  const rollup = { total: 1, done: 0, blocked: 0, uncertain: 0, unavailable: 0 };
  const record = (id, title) => ({ id, title, status: 'PLANNED', depends_on: [] });
  const workspace = (id, children, rows) => ({ id, children, rows, links: [], rollup });
  const parent = workspace('suite', ['web', 'cli'], [{ ...record('RELEASE-1', 'Release'), depends_on: ['AUTH-1'] }]);
  parent.links = [{ workspace: 'web', code: 'AUTH-1', status: 'BLOCKED', recorded: 'COMPLETE', drift: true }];
  const family = {
    root: 'suite',
    issues: [],
    workspaces: [
      parent,
      workspace('web', ['docs'], [{ ...record('AUTH-1', 'Sign in from the web'), status: 'BLOCKED' }]),
      workspace('cli', ['docs'], [record('AUTH-1', 'Sign in from the terminal')]),
      workspace('docs', [], [record('HELP-1', 'Sign in guide')]),
    ],
  };
  function View() {
    const [route, set] = React.useState({});
    return <Combination family={family} route={route} go={(next) => set({ ...route, ...next })} />;
  }
  render(<View />);
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'sign in' } });
  expect(screen.getAllByRole('button', { name: /Sign in/ })).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: /cli.*AUTH-1.*Sign in/ }));
  expect(screen.getByText('Sign in from the terminal')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^suite / }));
  fireEvent.click(screen.getByRole('button', { name: /RELEASE-1/ }));
  fireEvent.click(screen.getByRole('button', { name: /web.*AUTH-1.*Blocked/ }));
  expect(screen.getByText('Sign in from the web')).toBeTruthy();
});

it('restores the expanded roadmap scroll and focus independently of the page on Back', async () => {
  function View() {
    const root = React.useRef(null);
    const [, go] = useRoute('suite', root);
    return (
      <section ref={root}>
        <dialog open>
          <button data-rm="child-web/ABC" onClick={() => go({ record: 'ABC' })}>
            Inspect result
          </button>
        </dialog>
      </section>
    );
  }
  const original = { state: history.state, url: location.href };
  try {
    render(<View />);
    const dialog = screen.getByRole('dialog');
    const result = screen.getByRole('button', { name: 'Inspect result' });
    dialog.parentNode.scrollTop = 45;
    dialog.scrollTop = 810;
    result.focus();
    fireEvent.click(result);
    result.blur();
    dialog.scrollTop = 0;
    dialog.parentNode.scrollTop = 0;
    history.back();
    await waitFor(() => expect(document.activeElement).toBe(result));
    expect(dialog.parentNode.scrollTop).toBe(45);
    expect(dialog.scrollTop).toBe(810);
  } finally {
    history.replaceState(original.state, '', original.url);
  }
});

it('shows peers as siblings, searches across owners and keeps equal codes separate', () => {
  const workspaces = ['base', 'peer'].map(id => ({
    id, links: [], children: [], rollup: { total: 1, done: 0, blocked: 0, uncertain: 0, unavailable: 0 },
    rows: [{ id: 'SAME-1', title: id + ' title', status: 'PLANNED', depends_on: [] }],
  }));
  const family = { root: 'base', issues: [], workspaces, comparison: true };
  function View() {
    const [route, set] = React.useState({});
    return <Combination family={family} route={route} go={next => set({ ...route, ...next })} />;
  }
  render(<View />);
  const nav = screen.getByRole('navigation', { name: 'Independent roadmaps' });
  expect(nav.querySelectorAll('ul > li')).toHaveLength(2);
  expect(nav.querySelector('ul ul')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SAME' } });
  expect(screen.getByRole('button', { name: /base .*SAME-1 · base title/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /peer .*SAME-1 · peer title/ }));
  expect(screen.getByRole('button', { name: /peer ·/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Close record' })).toBeTruthy();
});

it('traces direct dependents back to their owners without treating inclusion or equal codes as dependencies', () => {
  const record = (id, title, depends_on = []) => ({ id, title, status: 'PLANNED', depends_on });
  const workspace = (id, children, rows) => ({
    id, children, rows, links: [], rollup: { total: rows.length, done: 0, blocked: 0, uncertain: 0, unavailable: 0 },
  });
  const suite = workspace('suite', ['web', 'cli'], [
    record('RELEASE', 'Publish the new version', ['AUTH', 'AUTH']),
    record('LATER', 'Notify customers', ['RELEASE']),
    record('OTHER', 'Unrelated'),
  ]);
  suite.links = [{ workspace: 'web', code: 'AUTH', status: 'COMPLETE' }];
  suite.unclassified = [record('CHECK', 'Unverified ownership', ['AUTH'])];
  const web = workspace('web', [], [record('MOBILE', 'Mobile login', ['AUTH'])]);
  web.references = [{ ...record('AUTH', 'Web sign in'), status: 'COMPLETE', archived: true }];
  const cli = workspace('cli', [], [record('AUTH', 'Shell sign in'), record('LOGIN', 'Shell login', ['AUTH'])]);
  const family = { root: 'suite', workspaces: [suite, web, cli], issues: [] };
  function View() {
    const [route, set] = React.useState({ branch: 'web', record: 'AUTH' });
    return <Combination family={family} route={route} go={(patch) => set({ ...route, ...patch })} />;
  }
  render(<View />);
  const impact = screen.getByRole('group', { name: /Direct dependents/ });
  expect(impact.querySelectorAll('button')).toHaveLength(2);
  expect(impact.textContent).toContain('web / MOBILE');
  fireEvent.click(screen.getByRole('button', { name: /suite \/ RELEASE.*Publish the new version/ }));
  expect(screen.getByText('RELEASE · Not started')).toBeTruthy();
  expect(screen.getByRole('button', { name: /suite \/ LATER.*Notify customers/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'web / AUTH · Complete' }));
  expect(screen.getByText('Web sign in')).toBeTruthy();
});

it('links the exact project receipt and never guesses a short code in a portfolio', () => {
  const roadmap = { workspace: 'sample', portfolio: true };
  expect(featureHref(roadmap, 'ONE')).toBeNull();
  const params = new URLSearchParams(featureHref(roadmap, 'ONE', 'app'));
  expect(params.get('rm')).toBe('sample');
  expect(params.get('rm_item')).toBe('app:ONE');
  expect(params.get('rm_tab')).toBe('list');
});

it('F-13: keeps the record chosen in the parent open beside its members, in the address too', async () => {
  const rollup = { total: 1, done: 0, blocked: 0, uncertain: 0, unavailable: 0 };
  const space = (id, code, children = []) => ({ id, rollup, children, links: [],
    rows: [{ id: code, title: code + ' work', group: 'Now', source: 'record', status: 'PLANNED', depends_on: [] }] });
  const family = { root: 'pair-desk', issues: [],
    workspaces: [space('pair-desk', 'PA-1', ['hist-desk', 'edit-desk']), space('hist-desk', 'HD-1'), space('edit-desk', 'ED-1')] };
  function View() {
    const root = React.useRef(null);
    const [route, go] = useRoute('pair-desk', root);
    return <div ref={root}><Combination family={family} route={route} go={go} /></div>;
  }
  const choose = (code) => fireEvent.click(document.querySelector('.rc-item[title^="' + code + '"]'));
  const enter = (id) => fireEvent.click(document.querySelector('[data-rm="branch-' + id + '"]'));
  const also = () => screen.queryByRole('region', { name: 'Also open' })?.textContent ?? '';
  history.replaceState(null, '', '/?view=tree');
  const view = render(<View />);
  choose('PA-1');
  enter('hist-desk');
  expect(also()).toContain('pair-desk / PA-1');
  choose('HD-1');
  enter('edit-desk');
  expect(also()).toMatch(/pair-desk \/ PA-1.*hist-desk \/ HD-1/);
  view.unmount(); // a reload reads the same from the address
  render(<View />);
  expect(also()).toMatch(/pair-desk \/ PA-1.*hist-desk \/ HD-1/);
  fireEvent.click(screen.getByRole('button', { name: 'Close hist-desk / HD-1' }));
  expect(also()).not.toContain('HD-1');
  fireEvent.click(screen.getByRole('button', { name: 'Go to PA-1' }));
  expect(screen.getByRole('region', { name: 'PA-1' })).toBeTruthy();
  expect(also()).toBe('');
  history.replaceState(null, '', '/');
});
