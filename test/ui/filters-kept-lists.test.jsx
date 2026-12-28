/** Row 2 of the small leftovers (COMP-ROOM-ROADMAP): the lists that still forgot their search or filter after Back. */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

vi.mock('../../src/lib/clients/stratum.js', async (real) => ({
  ...(await real()), createStratumDataClient: () => ({ listRuns: async () => [] }),
}));

import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import { model } from '../../src/overview/model.js';
import { OverviewView } from '../../src/overview/Overview.jsx';
import { EffortDetail } from '../../src/overview/Work.jsx';
import { Queue } from '../../src/overview/Capacity.jsx';
import ProjectWork from '../../src/overview/ProjectWork.jsx';
import ContextFilesTab from '../../src/components/vision/ContextFilesTab.jsx';
import EventTimeline from '../../src/components/vision/EventTimeline.jsx';
import TimeEvidence from '../../src/components/cockpit/process/TimeEvidence.jsx';
import { History } from '../../src/components/cockpit/process/LessonHistory.jsx';
import { WorkNames } from '../../src/components/cockpit/ops/looks/WorkNames.jsx';
import { QueueConflicts } from '../../src/components/roadmap/reader/QueueConflicts.jsx';
import { Learning } from '../../src/components/roadmap/reader/Execution.jsx';
import { PortfolioNetwork } from '../../src/components/roadmap/reader/PortfolioNetwork.jsx';
import { combinedIndex } from '../../src/components/roadmap/reader/shortlist.js';
import { WorkViews } from '../../src/components/roadmap/reader/WorkViews.jsx';

const noop = () => {};
const files = Array.from({ length: 12 }, (_, i) => ({ path: 'docs/features/F-1/note-' + i + '.md', revision: 'r' + i }));
beforeEach(() => {
  sessionStorage.clear();
  setWorkspaceId('one');
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  vi.spyOn(console, 'warn').mockImplementation(noop);
  globalThis.fetch = vi.fn(async (url) => new Response(JSON.stringify(String(url).includes('/api/files')
    ? { files, prefix: 'docs/features/F-1/' } : { sessions: [], rows: [], total: 0 }), { status: 200 }));
});
afterEach(() => { cleanup(); setWorkspaceId(null); vi.restoreAllMocks(); });

const pieces = [{ id: 'p1', name: 'First step', state: 'next' }, { id: 'p2', name: 'Second step', state: 'done' }];
const efforts = [{ id: 'w', name: 'Wave', state: 'next', pieces }, { id: 'v', name: 'Other', state: 'done', pieces }];
const overview = (extra) => model('demo', { asOf: '2026-12-24T03:00:00Z', waiting: [], efforts, ...extra }, null);
const features = [{ id: 'PAY-1', title: 'Invoices', status: 'PLANNED' }, { id: 'PAY-2', title: 'Refunds', status: 'COMPLETE' }];
const split = { known: 1, unknown: 1, outside: 0, byRule: {} };
const time = { revision: 'a'.repeat(64), timeSplit: split, warnings: [], value: { rows: 2 } };
const reader = {
  data: { workspace: 'one', features: [] }, route: {}, go: noop, index: { byId: new Map() },
  observations: { status: 'ok', last: { coverage: 'partial', unverified: [] }, rows: [] }, summary: { rows: [], items: [] },
};
const disputes = [{ id: 'UNIT-0', risk: 'ready', occurrences: [{ lane: 'ops', state: 'ready', targets: [] }] }];
const live = [{ key: 'k', name: 'Pay', id: 'PAY-1', lane: 'main', date: '2026-12-24', state: 'running' }];

const SEARCHES = [
  ['the efforts on the overview', () => <OverviewView data={overview()} page="work" go={noop} refresh={noop} />, 'Find an effort'],
  ['the steps of an effort', () => <EffortDetail e={efforts[0]} data={overview()} open={noop} choose={noop} />, 'Find step'],
  ['the features of a plain project', () => <ProjectWork page="work" data={{ projectWork: { items: features, skipped: 0 } }} />, 'Find a feature'],
  ['the Cadence queue', () => <Queue data={{ ...overview(), queue: [], stale: [] }} />, 'Search queue'],
  ['the files of a feature', () => <ContextFilesTab featureCode="F-1" />, 'Filter feature files'],
  ['the names of live work', () => <WorkNames items={live} data={{}} ui={{}} searchable />, 'Find live work'],
  ['the feature picker of the roadmap', () => <WorkViews {...reader} />, 'Select a feature'],
];
it.each(SEARCHES)('%s: the search is there after Back, only in its project', async (_name, view, label) => {
  const first = render(view());
  fireEvent.change(await screen.findByLabelText(label), { target: { value: 'pay' } });
  first.unmount();
  const back = render(view());
  expect((await screen.findByLabelText(label)).value).toBe('pay');
  back.unmount();
  setWorkspaceId('two');
  render(view());
  expect((await screen.findByLabelText(label)).value).toBe('');
});

const PICKS = [
  ['effort status', () => <OverviewView data={overview()} page="work" go={noop} refresh={noop} />, 'Effort status', 'done'],
  ['queue status', () => <Queue data={{ ...overview(), queue: [], stale: [] }} />, 'Queue status', 'blocked'],
  ['time evidence', () => <TimeEvidence lane="main" reading={time} />, 'Time evidence filter', 'known'],
];
it.each(PICKS)('%s: the choice is there after Back', (_name, view, label, value) => {
  const first = render(view());
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  first.unmount();
  render(view());
  expect(screen.getByLabelText(label).value).toBe(value);
});

it('time evidence keeps the unit that was looked for, asks for it again, and Clear empties the box', async () => {
  const view = <TimeEvidence lane="main" reading={time} />;
  const first = render(view);
  const unit = () => screen.getByLabelText('Unit ID');
  fireEvent.change(unit(), { target: { value: 'pay-1' } });
  fireEvent.submit(unit().closest('form'));
  first.unmount();
  globalThis.fetch.mockClear();
  render(view);
  expect(unit().value).toBe('pay-1');
  expect(String(globalThis.fetch.mock.calls[0][0])).toContain('q=pay-1');
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(unit().value).toBe('');
});

it('a kept rule that no row has any more falls back to the usual start, not to an empty choice', () => {
  const withRule = { ...time, timeSplit: { ...split, byRule: { 'U-a': 1 } } };
  const first = render(<TimeEvidence lane="main" reading={withRule} />);
  fireEvent.change(screen.getByLabelText('Time evidence filter'), { target: { value: 'U-a' } });
  expect(screen.getByLabelText('Time evidence filter').value).toBe('U-a');
  first.unmount();
  render(<TimeEvidence lane="main" reading={time} />);
  expect(screen.getByLabelText('Time evidence filter').value).toBe('unknown');
});

it('the status chosen for project features is kept', () => {
  const view = <ProjectWork page="work" data={{ projectWork: { items: features, skipped: 0 } }} />;
  const buttons = () => within(screen.getByRole('group', { name: 'Filter by feature status' })).getAllByRole('button');
  const first = render(view);
  fireEvent.click(buttons()[1]);
  const chosen = buttons()[1].textContent;
  first.unmount();
  render(view);
  expect(buttons().find((b) => b.getAttribute('aria-pressed') === 'true').textContent).toBe(chosen);
});

it('a status that no feature has any more shows all features again', () => {
  const page = (items) => <ProjectWork page="work" data={{ projectWork: { items, skipped: 0 } }} />;
  const first = render(page(features));
  fireEvent.click(within(screen.getByRole('group', { name: 'Filter by feature status' })).getAllByRole('button')[1]);
  first.unmount();
  render(page([{ ...features[0], status: 'BLOCKED' }]));
  expect(screen.getByText('Invoices')).toBeTruthy();
});

it('the duplicate units keep both filters', () => {
  const view = <QueueConflicts reading={{ disputed: 1, disputes }} />;
  const first = render(view);
  fireEvent.change(screen.getByRole('combobox', { hidden: true }), { target: { value: 'all' } });
  fireEvent.change(screen.getByRole('searchbox', { hidden: true }), { target: { value: 'unit' } });
  first.unmount();
  render(view);
  expect(screen.getByRole('combobox', { hidden: true }).value).toBe('all');
  expect(screen.getByRole('searchbox', { hidden: true }).value).toBe('unit');
});

it('the timeline keeps its category per feature', () => {
  const chip = () => screen.getByRole('button', { name: /^Gate/ });
  const first = render(<EventTimeline featureCode="F-1" itemId="a" />);
  const before = chip().className;
  fireEvent.click(chip());
  const chosen = chip().className;
  expect(chosen).not.toBe(before);
  first.unmount();
  const back = render(<EventTimeline featureCode="F-1" itemId="a" />);
  expect(chip().className).toBe(chosen);
  back.unmount();
  render(<EventTimeline featureCode="F-2" itemId="b" />);
  expect(chip().className).toBe(before);
});

it('a map of the roadmap keeps its search until that map is closed', () => {
  const rows = [{ id: 'SHIP', title: 'Release', status: 'PLANNED', depends_on: ['AUTH'] }, { id: 'AUTH', title: 'Sign-in', status: 'PLANNED', depends_on: [] }];
  const family = { workspaces: [{ id: 'suite', links: [], rows }] };
  function Page() {
    const [route, set] = React.useState({ topology: 'direct', record: 'SHIP' });
    return <PortfolioNetwork {...{ family, graph: combinedIndex(family), open: noop, route, current: family.workspaces[0], record: rows[0] }} go={(c) => set((r) => ({ ...r, ...c }))} />;
  }
  const beside = () => within(screen.getByRole('region', { name: 'Map 2' }));
  const more = () => fireEvent.click(screen.getByRole('button', { name: 'Open a map beside' }));
  const first = render(<Page />);
  more();
  fireEvent.change(beside().getByRole('searchbox'), { target: { value: 'sign' } });
  first.unmount();
  render(<Page />);
  more();
  expect(beside().getByRole('searchbox').value).toBe('sign');
  fireEvent.click(beside().getByRole('button', { name: 'Close map 2' }));
  more();
  expect(beside().getByRole('searchbox').value).toBe('');
});

it('the outcome tile of Learning is kept', () => {
  const tile = () => screen.getByRole('button', { name: /Failed jobs/ });
  const first = render(<Learning {...reader} />);
  fireEvent.click(tile());
  first.unmount();
  render(<Learning {...reader} />);
  expect(tile().getAttribute('aria-pressed')).toBe('true');
});

it('the outcome of a lesson text is kept, and can still be taken back when no run has it now', () => {
  const offer = (outcome) => ({ revisionId: 'r1', clusterId: 'c1', runId: 'run-' + outcome, stepId: 'plan', outcome, at: '2026-12-20T10:00:00Z' });
  const reading = (...offers) => ({
    observedAt: '2026-12-24T03:00:00Z', inline: true, deliver: true, decisions: [], issues: [], offers,
    revisions: [{ revisionId: 'r1', clusterId: 'c1', number: 1, claim: 'Check totals', guidance: 'Check totals', origins: [], at: '2026-12-19T10:00:00Z' }],
  });
  const tile = () => screen.getByRole('button', { name: /^Failure recurred/, hidden: true });
  const first = render(<History reading={reading(offer('not-holding'), offer('held'))} />);
  fireEvent.click(tile());
  expect(tile().getAttribute('aria-pressed')).toBe('true');
  first.unmount();
  render(<History reading={reading(offer('held'))} />);
  expect(tile().getAttribute('aria-pressed')).toBe('true');
  expect(tile().disabled).toBe(false);
  fireEvent.click(tile());
  expect(tile().getAttribute('aria-pressed')).toBe('false');
});
