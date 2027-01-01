import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { model } from '../../src/overview/model.js';
import { OverviewView } from '../../src/overview/Overview.jsx';
import { Attention, Detail, Efforts } from '../../src/overview/Work.jsx';
import ProjectWork from '../../src/overview/ProjectWork.jsx';

const noop = () => {};
const ask = { id: 'q1', title: 'Ship it?' };
const broken = { asks: { ok: false, why: 'decision records unreadable (damaged)' } };
const read = (extra) => model('demo', { asOf: '2026-12-24T03:00:00Z', waiting: [], efforts: [], ...extra }, null);
const page = (data) => render(<OverviewView data={data} page="review" go={noop} refresh={noop} renderPage={() => <p>answer list</p>} />);
afterEach(cleanup);

it('A02-F1: the decisions count never says none while a source is unread', () => {
  const say = (data) => {
    const { container, unmount } = render(<Attention data={data} filter={noop} go={noop} />);
    const text = container.textContent;
    unmount();
    return text;
  };
  expect(say(read({ sources: broken }))).toContain('Decisions could not be read');
  expect(say(read({ sources: broken, waiting: [ask] }))).toContain('1 awaiting your decision, others could not be read');
  expect(say(read({ sources: { asks: { ok: true, absent: true } } }))).toContain('No decisions recorded yet');
  expect(say(read({ sources: { asks: { ok: true } } }))).toContain('No decisions waiting');
});

it('A02-F1: the Decisions page names what could not be read and keeps what is known', () => {
  page(read({ sources: broken, waiting: [ask] }));
  expect(screen.getByTestId('overview-decisions-unread').textContent).toMatch(/^Some decisions could not be read\. Only/);
  expect(screen.getByText('answer list')).toBeTruthy();
  cleanup();
  page(read({ sources: broken }));
  expect(screen.getByTestId('overview-decisions-unread').textContent).toContain('There may be some waiting for you.');
  expect(screen.queryByText('answer list')).toBeNull();
  cleanup();
  page(read({ sources: { asks: { ok: true, absent: true } } }));
  expect(screen.getByText('No decisions are recorded for this project yet.')).toBeTruthy();
  expect(screen.queryByTestId('overview-decisions-unread')).toBeNull();
});

it('an approval that was answered here is a decision, in the reading from before the answer too', () => {
  const absent = read({ sources: { asks: { ok: true, absent: true } } });
  const approvals = (rows) => ({ rows, other: [], unplaced: [], followUps: [], unread: [], followUpsUnread: [] });
  const gate = { key: 'gate:g1', kind: 'compose-gate', gateId: 'g1', title: 'Approve the plan' };
  const view = (rows, page, workspaceId = 'books') => <OverviewView data={absent} approvals={approvals(rows)} workspaceId={workspaceId}
    page={page} go={noop} refresh={noop} renderPage={() => <p>answer list</p>} />;
  const { container, rerender } = render(view([gate], 'home'));
  rerender(view([], 'home'));
  expect(container.textContent).toContain('No decisions waiting');
  expect(container.textContent).not.toContain('No decisions recorded yet');
  rerender(view([], 'review'));
  expect(screen.queryByText('No decisions are recorded for this project yet.')).toBeNull();
  rerender(view([], 'review', 'other'));
  expect(screen.getByText('No decisions are recorded for this project yet.')).toBeTruthy();
});

it('A02-F1: the home of a plain project says it too', () => {
  render(<ProjectWork page="home" data={read({ sources: broken, projectWork: { items: [], skipped: 0 } })} />);
  expect(screen.getByRole('alert').textContent).toContain('Decisions could not be read');
});

it('A02-F3: steps of a run that could not be read are unknown, not waiting and not 0 done', () => {
  const pieces = ['a', 'b'].map((id) => ({ id, name: id, state: 'unknown' }));
  render(<Efforts data={read({ efforts: [{ id: 'w', name: 'Wave', state: 'unknown', pieces }] })} compact open={noop} filter={noop} state="all" />);
  const row = screen.getByTestId('overview-effort-w').textContent;
  expect(row).toContain('2 unknown');
  expect(row).toContain('Progress unknown');
  expect(row).not.toMatch(/waiting|0 of 2/);
});

it('A02-N3, A02-N4: a finished step says what its record lacks: the finish time, the folder', () => {
  const recorded = { run: 'r', step: 's', number: 1, at: '2026-12-24T12:00:00Z' }; // midday: the same date in every time zone from -12 to +11
  const pieces = [
    { id: 'w#a', name: 'a', state: 'done', doneAt: null, today: { unit: 'U-A', gone: true }, line: { text: 'a: done', cites: [] } },
    { id: 'w#b', name: 'b', state: 'done', recorded, doneAt: recorded.at, today: { unit: 'U-B' }, line: { text: 'b: done', cites: [] } },
    { id: 'w#c', name: 'c', state: 'wait', today: { unit: 'U-C' }, line: { text: 'c: waits', cites: [] } },
    { id: 'w#d', name: 'd', state: 'done', doneAt: recorded.at, today: { unit: 'U-D' }, line: { text: 'd: done', cites: [] } },
  ];
  const data = read({ efforts: [{ id: 'w', name: 'Wave', state: 'done', pieces }] });
  const say = (i) => {
    const e = data.efforts[0];
    const { container, unmount } = render(<Detail p={e.pieces[i]} e={e} data={data} open={noop} toggle={noop} plan={[]} />);
    const text = container.textContent;
    unmount();
    return text;
  };
  expect(say(0)).toContain('The finish time is not recorded.');
  expect(say(0)).toContain('The record folder of this step is missing');
  expect(say(1)).not.toMatch(/not recorded|missing/);
  expect(say(2)).not.toMatch(/not recorded|missing/);
  expect(say(3)).toMatch(/Finished · 24 Dec/);
});

it.each([
  ['other', { other: [{ key: 'other', title: 'Elsewhere', placement: 'elsewhere' }] }, '1 other approval'],
  ['review', { followUps: [{ key: 'review:one', kind: 'review', title: 'Look again' }] }, '1 Cadence follow-up'],
  ['partial', { followUpsUnread: ['reviews of landed work'] }, 'No questions waiting, reviews of landed work could not be read'],
])('an empty personal queue with %s work avoids a false all-clear on both screens', (_, extra, words) => {
  const approvals = { rows: [], unread: [], ...extra };
  const data = read({ sources: { asks: { ok: true } } });
  const { container, unmount } = render(<Attention data={data} approvals={approvals} filter={noop} go={noop} />);
  const button = container.querySelector('button');
  expect(button.textContent).toBe(words);
  expect(button.querySelector('svg.next')).toBeTruthy();
  expect(button.querySelector('svg.done')).toBeNull();
  unmount();
  const first = read({ sources: { asks: { ok: true, absent: true } } });
  render(<OverviewView data={first} page="review" approvals={approvals} go={noop} refresh={noop} renderPage={() => <p>answer list</p>} />);
  expect(screen.queryByText('No decisions are recorded for this project yet.')).toBeNull();
  expect(screen.getByText('answer list')).toBeTruthy();
});
