// How many records one page of a Monitor list holds, in the popup and in Command center.
import React from 'react';
import { afterEach, expect, test } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { WorkList } from '../../src/overview/monitor/ProjectRecords.jsx';
import { Dashboard } from '../../src/overview/monitor/ActivityProfile.jsx';
import { inspectIndex } from '../../src/overview/monitor/profile.js';
import { useSuiteSearch } from '../../src/overview/destinations.js';
import { monitorLocation } from '../../lib/monitor-location.js';

afterEach(() => history.replaceState(null, '', '/'));

const group = { key: 'atlas', product: 'Atlas', project: 'Atlas' };
const entries = Array.from({ length: 30 }, (_, i) => ({ group, row: {
  key: 'job-' + i, status: 'ready', latest: Date.parse('2026-12-31T10:00:00Z'), events: [], unit: { id: 'JOB-' + i, title: 'Task ' + i },
} }));
const rows = () => document.querySelectorAll('button.pm-row').length;
const place = () => document.querySelector('.pm-pages').textContent;

test('the records popup shows twelve rows per page', () => {
  render(<WorkList entries={entries} inspect={() => {}} />);
  expect(rows()).toBe(12);
  expect(place()).toContain('1–12 of 30');
  fireEvent.click(screen.getByLabelText('Next items'));
  fireEvent.click(screen.getByLabelText('Next items'));
  expect(place()).toContain('25–30 of 30');
  expect(rows()).toBe(6);
});

test('the Command center table keeps eight rows per page', () => {
  render(<WorkList table entries={entries} inspect={() => {}} />);
  expect(rows()).toBe(8);
  expect(place()).toContain('1–8 of 30');
});

const at = '2026-12-31T10:00:00Z';
const read = inspectIndex({ asOf: at, projectLanes: ['dev'], units: Array.from({ length: 30 }, (_, i) => ({
  id: 'JOB-' + i, lane: 'dev', product: 'Atlas', project: 'Map', title: 'Task ' + i, dispatchedAt: at, state: i % 2 ? 'review' : 'held',
})) });
function Home() {
  return <Dashboard read={read} workspaceId="sample" source={{}} data={{ efforts: [] }}
    selection={monitorLocation(useSuiteSearch(), 'sample')} />;
}
const table = () => document.querySelector('.pm-table');
const tablePage = () => table().querySelector('.pm-pages').textContent;
const next = () => fireEvent.click(table().querySelector('[aria-label="Next items"]'));
const byState = () => screen.getByRole('button', { name: 'State ↕' });

test('Command center keeps its page and order in the address, and opens there again', () => {
  history.replaceState(null, '', '/?monitorWorkspace=sample&monitorLayout=command');
  const { unmount } = render(<Home />);
  next();
  fireEvent.click(byState());
  expect(tablePage()).toContain('1–8 of 30'); // another order starts on its first page
  next();
  next();
  expect(tablePage()).toContain('17–24 of 30');
  const shown = table().textContent;
  const address = location.search;
  expect(monitorLocation(address, 'sample')).toMatchObject({ layout: 'command', listPage: 2, listSort: 'state' });
  unmount();
  history.replaceState(null, '', '/?view=first&tab=work');
  history.replaceState(null, '', address);
  render(<Home />);
  expect(tablePage()).toContain('17–24 of 30');
  expect(byState().getAttribute('aria-pressed')).toBe('true');
  expect(table().textContent).toBe(shown);
});

test('a narrower choice or another period starts the table on its first page and keeps the order', () => {
  history.replaceState(null, '', '/?monitorWorkspace=sample&monitorLayout=command&monitorListPage=2&monitorListSort=state');
  render(<Home />);
  fireEvent.change(screen.getByLabelText('Queue state'), { target: { value: 'held' } });
  expect(tablePage()).toContain('1–8 of 15');
  expect(byState().getAttribute('aria-pressed')).toBe('true');
  next();
  fireEvent.change(screen.getByLabelText('Monitor period'), { target: { value: '7' } });
  expect(tablePage()).toContain('1–8 of 15');
});

test('a page past the end shows the last one, and a damaged place is refused like any other choice', () => {
  history.replaceState(null, '', '/?monitorWorkspace=sample&monitorLayout=command&monitorListPage=99');
  render(<Home />);
  expect(tablePage()).toContain('25–30 of 30');
  const base = '?monitorWorkspace=sample&monitorLayout=command&';
  expect(monitorLocation(base + 'monitorListPage=-1', 'sample').invalid).toBe(true);
  expect(monitorLocation(base + 'monitorListSort=lane', 'sample').invalid).toBe(true);
  expect(monitorLocation('?monitorWorkspace=sample&monitorListPage=1', 'sample').invalid).toBe(true);
});
