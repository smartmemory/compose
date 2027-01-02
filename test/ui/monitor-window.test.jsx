// Exercise the combined Monitor toolbar through the same URL and selector as the running app.
import React from 'react';
import { test, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Dashboard } from '../../src/overview/monitor/ActivityProfile.jsx';
import { inspectIndex } from '../../src/overview/monitor/profile.js';
import { useSuiteSearch } from '../../src/overview/destinations.js';
import { monitorLocation } from '../../lib/monitor-location.js';

const at = n => new Date(2026, 11, n, 10).toISOString();
const item = (id, day, extra = {}) => ({
  id, lane: 'dev', product: 'Atlas', project: id, title: 'Task ' + id, dispatchedAt: at(day), state: 'review', ...extra,
});
const units = [
  item('Main', 30, { state: 'held', targetRelease: '2.1.0' }),
  item('B', 22), item('C', 29), item('D', 31), item('E', 31, { product: 'Branch' }),
  item('Patch', 28, { project: 'Main', targetRelease: '2.0.2', state: 'landed', landedAt: at(30) }),
  item('Patch2', 29, { project: 'Main', targetRelease: '2.0.11', state: 'landed', landedAt: at(31) }),
];
const read = inspectIndex({ asOf: at(31), units, projectLanes: ['dev'] });
const choose = (name, value) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const select = name => fireEvent.click(screen.getByRole('button', { name, exact: true }));
const summary = () => document.querySelector('.pm-summary').textContent;

function Home({ roadmap }) {
  return <Dashboard read={read} workspaceId="sample" roadmap={roadmap} source={{}} data={{ efforts: [] }}
    selection={monitorLocation(useSuiteSearch(), 'sample')} />;
}
afterEach(() => history.replaceState(null, '', '/'));

test('five projects without a group pager, shared dates and state in Portfolio, Landscape, Command center and Activity', () => {
  render(<Home />);
  expect(document.querySelectorAll('.pm-card')).toHaveLength(5);
  expect(document.querySelectorAll('.pm-summary .pm-pages')).toHaveLength(0);
  expect(summary()).toContain('7 records');
  expect(document.querySelector('.pm-top').contains(screen.getByLabelText('Period ending'))).toBe(true);
  choose('Monitor period', '7');
  expect(summary()).toContain('6 records');
  expect(document.querySelectorAll('.pm-card')).toHaveLength(4);
  select('Landscape');
  choose('Period ending', '2026-12-30');
  expect(summary()).toContain('4 records');
  choose('Queue state', 'held');
  expect(summary()).toContain('1 record');
  expect(document.querySelectorAll('.pm-card')).toHaveLength(1);
  expect(document.querySelectorAll('.pm-sky i')).toHaveLength(1);
  select('Command center');
  expect(document.querySelectorAll('.pm-table button.pm-row')).toHaveLength(1);
  select('Activity');
  expect(screen.getByLabelText('Period ending').value).toBe('2026-12-30');
  expect(screen.getByLabelText('Queue state').value).toBe('held');
  expect(document.querySelectorAll('.mon-records button.mon-row')).toHaveLength(1);
  expect(screen.getByLabelText('Monitor period').value).toBe('7');
});

test('the Landscape release selection stays local and the detail control is explicit', () => {
  render(<Home />);
  select('Landscape');
  const card = within(screen.getByRole('group', { name: 'Atlas / Main' }));
  const selector = within(card.getByRole('group', { name: 'Target release' }));
  const earlier = selector.getByRole('button', { name: '2.0.x' });
  expect(earlier.getAttribute('aria-pressed')).toBe('false');
  const before = location.href;
  fireEvent.click(earlier);
  expect(location.href).toBe(before);
  expect(earlier.getAttribute('aria-pressed')).toBe('true');
  expect(card.getByText(/2 records.*2 landed/)).toBeTruthy();
  expect(card.getByRole('button', { name: /View details/ })).toBeTruthy();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.querySelectorAll('.pm-sky')).toHaveLength(5);
});

test('pointing at one day lines up the same interval across all charts, including quiet ones', () => {
  render(<Home />);
  choose('Monitor period', '7');
  const initial = document.querySelector('.pm-sky button');
  fireEvent.pointerEnter(initial);
  expect(document.querySelectorAll('.pm-sky button[data-current]')).toHaveLength(4);
  fireEvent.focus(initial);
  fireEvent.keyDown(initial, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(initial.nextElementSibling);
  expect(document.querySelectorAll('.pm-sky button:nth-child(2)[data-current]')).toHaveLength(4);
  fireEvent.keyDown(document.activeElement, { key: 'End' });
  expect(document.querySelectorAll('.pm-sky button:last-child[data-current]')).toHaveLength(4);
});

test('the detailed view never widens a selected product while its directory is unavailable', () => {
  history.replaceState(null, '', '/?monitorWorkspace=sample&monitorProduct=Atlas&monitorLayout=activity');
  const { rerender } = render(<Home roadmap={{ status: 'reading' }} />);
  expect(screen.getByText(/Reading roadmap links for this product/)).toBeTruthy();
  expect(document.querySelector('.mon-metrics')).toBeNull();
  rerender(<Home roadmap={{ status: 'unread', error: 'HTTP 500' }} />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(document.querySelector('.mon-records')).toBeNull();
  rerender(<Home roadmap={{ status: 'ready', features: [] }} />);
  expect(document.querySelectorAll('.mon-records button.mon-row')).toHaveLength(6);
  expect(document.querySelector('.mon-records').textContent).not.toContain('Task E');
});


test('without target fields no release choices are manufactured from a source, a title or a date', () => {
  const noTargets = inspectIndex({ asOf: at(31), projectLanes: ['dev'], units: [
    item('Studio', 30, { sourceVersion: '2.0.2', title: 'Ready for release 2.1' }),
  ] });
  render(<Dashboard read={noTargets} workspaceId="sample" selection={{}} source={{}} data={{ efforts: [] }} />);
  expect(screen.queryByRole('group', { name: 'Target release' })).toBeNull();
  expect(document.querySelector('.pm-release-links')).toBeNull();
  expect(screen.getByText(/No work record names a release\. Planned versions are under Releases\./)).toBeTruthy();
  expect(screen.getByText(/Source 2.0.2/)).toBeTruthy();
});

test('a refreshed reading cannot silently switch a selected release to another', () => {
  const view = list => <Dashboard selection={{ layout: 'landscape' }} workspaceId="sample" source={{}} data={{ efforts: [] }}
    read={inspectIndex({ asOf: at(31), projectLanes: ['dev'], units: list })} />;
  const { rerender } = render(view(units));
  select('2.0.x');
  rerender(view(units.slice(0, 5)));
  expect(screen.getByRole('status').textContent).toContain('Target 2.0 is no longer available');
  expect(screen.queryByRole('button', { name: /View details/ })).toBeNull();
  select('See current targets');
  expect(screen.getByText('Target 2.1.0')).toBeTruthy();
});

test('distinct tasks sharing a long roadmap description keep their own titles in the work table', () => {
  const description = 'Shared feature notes '.repeat(300);
  const entries = ['Apply the first fix', 'Verify the result'].map((title, i) =>
    item('job-' + i, 30, { title, project: 'Maps', roadmapId: 'FEATURE' }));
  const data = inspectIndex({ asOf: at(31), units: entries, projectLanes: ['dev'] });
  const roadmap = { status: 'ready', features: [{ code: 'FEATURE', product: 'Atlas', project: 'Maps', title: description }] };
  render(<Dashboard selection={{ layout: 'command' }} workspaceId="sample" read={data} roadmap={roadmap}
    source={{}} data={{ efforts: [] }} />);
  const table = within(document.querySelector('.pm-table'));
  expect(table.getByText('Apply the first fix')).toBeTruthy();
  expect(table.getByText('Verify the result')).toBeTruthy();
  expect(table.queryByText(/Shared feature notes/)).toBeNull();
});

test('target and model columns do not invent values, and a target column needs at least one explicit value', () => {
  const view = entries => <Dashboard selection={{ layout: 'command' }} workspaceId="sample" source={{}} data={{ efforts: [] }}
    read={inspectIndex({ asOf: at(31), projectLanes: ['dev'], units: entries })} />;
  const unassigned = [item('Ready', 30, { state: 'ready', dispatchedAt: null, readyAt: at(29) })];
  const { rerender } = render(view(unassigned));
  expect(document.querySelector('.pm-head').textContent).not.toContain('Target');
  expect(document.querySelector('.pm-coverage').textContent).toContain('1 ready record without a milestone');
  rerender(view([...unassigned, item('Test', 31, { targetRelease: '2.0.5' })]));
  expect(document.querySelector('.pm-head').textContent).toContain('Target');
  expect([...document.querySelectorAll('.pm-target')].map(el => el.textContent)).toEqual(['2.0.5', 'Unknown']);
});

test('show a shared feature name once, with a separate ready record and no invented milestones', () => {
  const title = 'Safer walking routes';
  const roadmap = { status: 'ready', features: [{ code: 'MAP-1', title, project: 'Main', product: 'Atlas' }] };
  const entries = [
    item('Check signs', 30, { project: 'Main', features: ['MAP-1'] }),
    item('Check ramps', 31, { project: 'Main', features: ['MAP-1'], state: 'ready', dispatchedAt: null, readyAt: at(31) }),
    item('Check shops', 30, { project: 'Main', state: 'ready', dispatchedAt: null, readyAt: at(31) }),
  ];
  const read = inspectIndex({ asOf: at(31), units: entries, projectLanes: ['dev'] });
  const selection = { layout: 'activity', find: 'walking' };
  const draw = data => <Dashboard workspaceId="sample" selection={selection} read={read} source={{}} roadmap={data} data={{ efforts: [] }} />;
  const page = render(draw(roadmap));
  const results = screen.getByRole('region', { name: 'Monitor work records' });
  expect(within(results).getAllByText(title, { exact: false })).toHaveLength(1);
  expect(screen.getByText('1 ready without milestones in this interval')).toBeTruthy();
  expect(screen.getByText('Show 2 matching records')).toBeTruthy();
  expect(results.textContent).not.toContain('Check shops');
  fireEvent.click(screen.getByText('Show 2 matching records'));
  expect(document.activeElement.textContent).toContain('Check ramps');
  page.rerender(draw({ ...roadmap, error: 'Offline' }));
  expect(screen.getByText(/Showing last known roadmap links/)).toBeTruthy();
  expect(within(results).getAllByText(title, { exact: false })).toHaveLength(1);
  page.rerender(draw({ status: 'unread', error: 'Offline' }));
  expect(screen.getByText(/Could not load roadmap links/)).toBeTruthy();
  expect(within(results).queryByText(title, { exact: false })).toBeNull();
});

test('History needs one current, unambiguous link and a room to open', () => {
  const unit = item('Main', 30, { features: ['MAP-1'] });
  const feature = { id: 'Main:MAP-1', code: 'MAP-1', product: 'Atlas', project: 'Main', title: 'Safer walks' };
  const selection = { layout: 'activity', record: JSON.stringify(['dev', unit.id]) };
  function draw({ stale, error, offline, loading, fields, secondLane } = {}) {
    const units = secondLane ? [unit, { ...unit, lane: 'qa' }] : [unit];
    const read = inspectIndex({ asOf: at(31), projectLanes: ['dev', 'qa'], units }, stale);
    return <Dashboard workspaceId="sample" selection={selection} read={read} source={{}} data={{ efforts: [] }}
      onNavigate={offline ? undefined : () => {}} roadmap={{ status: loading ? 'reading' : 'ready', error, features: [{ ...feature, ...fields }] }} />;
  }
  const page = render(draw());
  const link = () => screen.queryByRole('button', { name: 'Feature history' });
  expect(link()).toBeTruthy();
  for (const state of [{ stale: true }, { error: 'Unavailable' }, { offline: true }, { loading: true },
    { fields: { ambiguous: true } }, { fields: { project: 'Archive' } }, { secondLane: true }]) {
    page.rerender(draw(state));
    expect(screen.getByText('MAP-1', { selector: 'button' })).toBeTruthy();
    expect(link()).toBeNull();
  }
  page.rerender(draw());
  expect(link()).toBeTruthy();
});
