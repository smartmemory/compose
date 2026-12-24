import React from 'react';
import { it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { model } from '../../src/overview/model.js';
import { OverviewView } from '../../src/overview/Overview.jsx';
import { Attention, Efforts } from '../../src/overview/Work.jsx';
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
  expect(screen.getByTestId('overview-decisions-unread').textContent).toMatch(/Some decisions could not be read \(decision records unreadable \(damaged\)\)/);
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
