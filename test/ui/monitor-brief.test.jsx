import React from 'react';
import { afterAll, afterEach, expect, test } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { Dashboard } from '../../src/overview/monitor/ActivityProfile.jsx';
import { visitFlow } from '../../src/overview/activity/visit.js';
import { inspectIndex } from '../../src/overview/monitor/profile.js';

// jsdom has the element but not showModal. Browser tests exercise native modality.
const dialogs = HTMLDialogElement.prototype;
const native = dialogs.showModal;
if (!native) dialogs.showModal = function showModal() { this.setAttribute('open', ''); };
afterAll(() => { if (!native) delete dialogs.showModal; });

const at = (d, h = 12) => new Date(2026, 11, d, h).toISOString();
const row = (id, d, h, extra) => ({
  id, title: 'Work ' + id, product: 'Atlas', project: 'Main', lane: 'a',
  state: 'landed', dispatchedAt: at(d - 1), landedAt: at(d, h), ...extra,
});
const units = [
  row('A', 31, 9, { milestones: { review: [at(31, 19), at(31, 20)], fix: [at(31, 21)] } }),
  row('B', 31, 10, { project: 'Tools' }), row('C', 31, 11, { product: 'Beta', project: 'Web' }),
  row('D', 30, 18, { reviewDoneAt: at(31, 12) }), row('E', 32, 2), row('F', 32, 16),
  row('H', 31, 8, { state: 'held', landedAt: null }), row('OLD', 8, 8, { state: 'held', landedAt: null }),
];
function home(list = units, selection = {}, overrides = {}) {
  const read = inspectIndex({ asOf: at(32), projectLanes: ['a','b'], units: list });
  return <Dashboard workspaceId="sample" read={{ ...read, ...overrides }}
    roadmap={{ status: 'ready', features: [] }} data={{ efforts: [] }} selection={selection} source={{}} />;
}
const click = name => fireEvent.click(screen.getByRole('button', { name }));
const popup = () => within(screen.getByRole('dialog'));
const day = () => popup().getByLabelText('Landing date');
const group = () => popup().getByLabelText('Landing project');
const titles = () => [...screen.getByRole('dialog').querySelectorAll('.pm-title')].map(el => el.textContent);
afterEach(() => history.replaceState(null, '', '/'));

test('the latest complete day uses the landing date, scopes work by product, and preserves local inspection', () => {
  render(home());
  const before = location.href;
  click(/Dec 31.*3 landing records/);
  expect(day().value).toBe('2026-12-31');
  expect(titles()).toEqual(['Work C', 'Work B', 'Work A']);
  expect(popup().getByText('Beta / Web')).toBeTruthy();
  expect(popup().getByText('Atlas / Tools')).toBeTruthy();
  const tools = within(group()).getByRole('option', { name: /Atlas \/ Tools/ });
  fireEvent.change(group(), { target: { value: tools.value } });
  expect(titles()).toEqual(['Work B']);
  fireEvent.click(popup().getByRole('button', { name: /Work B/ }));
  expect(popup().getByText(/B · a/)).toBeTruthy();
  click('Back to records');
  expect(titles()).toEqual(['Work B']);
  expect(day().value).toBe('2026-12-31');
  expect(location.href).toBe(before);
});

test('date changes honor the original window and filter, including the current partial day', () => {
  render(home(units, { layout: 'command', product: 'Atlas', days: 7 }));
  click(/Dec 31.*2 landing records/);
  expect(day().options).toHaveLength(7);
  expect(titles()).toEqual(['Work B', 'Work A']);
  fireEvent.change(day(), { target: { value: '2027-01-01' } });
  expect(titles()).toEqual(['Work E']);
  expect(popup().getByText(/Day in progress/)).toBeTruthy();
  fireEvent.change(day(), { target: { value: '2026-12-30' } });
  expect(titles()).toEqual(['Work D']);
});

test('a past one-day view joins its hourly slots, does not include a late review and handles a stale read', () => {
  render(home(units, { layout: 'landscape', days: 1, end: '2026-12-31' }, { stale: true }));
  click(/Dec 31.*3 landing records/);
  expect(popup().getByText(/Last known reading/)).toBeTruthy();
  expect(titles()).toEqual(['Work C', 'Work B', 'Work A']);
  expect(popup().queryByLabelText('Landing date')).toBeNull();
});

test('a single hold in the visible window opens the exact record without implying a request', () => {
  render(home());
  click('Held in view · 1');
  expect(popup().getByText(/H · a/)).toBeTruthy();
  expect(popup().queryByText(/OLD|needs you/i)).toBeNull();
});

test('a missing or newly empty selection never silently shows another group after refresh', () => {
  const { rerender } = render(home());
  click(/Dec 31.*3 landing records/);
  const web = within(group()).getByRole('option', { name: /Beta \/ Web/ });
  fireEvent.change(group(), { target: { value: web.value } });
  rerender(home(units.filter(u => u.id !== 'C')));
  expect(titles()).toEqual([]);
  expect(popup().getByText(/no longer in this reading/i)).toBeTruthy();
  click('Show all projects');
  expect(titles()).toEqual(['Work B', 'Work A']);
});

test('multiple lanes do not prove a unique task, and unread sources are explicit', () => {
  render(home([...units,row('A', 31, 7, { lane: 'b' })], {}, { partial: true }));
  click(/Dec 31.*4 landing records/);
  expect(titles()).toHaveLength(4);
  expect(popup().getByText(/Partial queue coverage/)).toBeTruthy();
  expect(popup().getByText(/same ID/i)).toBeTruthy();
});

test('a quiet date keeps the selected project and shows zero instead of borrowing from a sibling', () => {
  render(home());
  click(/Dec 31.*3 landing records/);
  const tools = within(group()).getByRole('option', { name: /Atlas \/ Tools/ });
  const value = tools.value;
  fireEvent.change(group(), { target: { value } });
  fireEvent.change(day(), { target: { value: '2026-12-30' } });
  expect(titles()).toEqual([]);
  expect(popup().getByRole('status').textContent).toMatch(/^0 landing records/);
  expect(group().value).toBe(value);
  fireEvent.change(day(), { target: { value: '2026-12-31' } });
  expect(titles()).toEqual(['Work B']);
});

test('a suggested assignment and an unassigned observation do not look like confirmed product links', () => {
  const unknown = { project: null, product: null };
  const read = inspectIndex({ asOf: at(32), projectLanes: ['a'], units: [
    row('COMP-TASK-1', 31, 10, unknown), row('UNKNOWN', 31, 11, unknown), row('OTHER', 31, 8),
  ] });
  render(<Dashboard workspaceId="SmartMemory" read={read} selection={{}}
    roadmap={{ status: 'ready', features: [] }} data={{ efforts: [] }} source={{}} />);
  click(/Dec 31.*3 landing records/);
  expect(popup().getByText(/1 suggested.*1 unassigned/)).toBeTruthy();
  expect(screen.getByRole('dialog').querySelectorAll('.pm-owner sup')).toHaveLength(1);
});

test('a second hold opens a scoped list and distinguishes a blocked lane from a held one', () => {
  render(home([...units, row('BLOCK', 31, 9, { state: 'blocked', landedAt: null })]));
  click('Held or blocked in view · 2');
  expect(titles()).toEqual(['Work BLOCK', 'Work H']);
  expect(popup().getByText('blocked')).toBeTruthy();
  fireEvent.click(popup().getByRole('button', { name: /Work H/ }));
  expect(popup().getByText(/H · a/)).toBeTruthy();
});

const mark = {
  origin: 'Monitor', workspace: 'sample', layout: 'portfolio', group: JSON.stringify(['Atlas', 'Main']),
  from: Date.parse(at(31, 0)), until: Date.parse(at(32, 0)),
};

test.each([{ workspace: 'different' }, { layout: 'landscape' }, { until: mark.until - 1 }])(
  'a mismatched replay place cannot reopen another project or interval %j', mismatch => {
    history.replaceState({ replayReturn: { ...mark, ...mismatch } }, '', '/');
    render(React.cloneElement(home(), { replay: visitFlow }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(history.state.replayReturn).toBeUndefined();
  });

test('return waits for the roadmap, keeps the exact group and does not reopen it twice', () => {
  history.replaceState({ replayReturn: mark }, '', '/');
  const view = status => React.cloneElement(home(units, { layout: 'portfolio', product: 'Atlas' }), {
    replay: visitFlow, roadmap: status === 'reading' ? { status } : { status, features: [] },
  });
  const { rerender, unmount } = render(view('reading'));
  expect(screen.queryByRole('dialog')).toBeNull();
  rerender(view('ready'));
  expect(popup().getByText('Atlas / Main')).toBeTruthy();
  expect(popup().getByText('Replay workspace activity')).toBe(document.activeElement);
  unmount();
  render(view('ready'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a project that left the reading cannot be replaced by a different group on return', () => {
  history.replaceState({ replayReturn: mark }, '', '/');
  render(React.cloneElement(home([units[1]]), { replay: visitFlow }));
  expect(popup().getByText(/no longer in the current reading/)).toBeTruthy();
  expect(popup().queryByText('Work B')).toBeNull();
  expect(popup().queryByText('Replay workspace activity')).toBeNull();
});
