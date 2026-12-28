// COMP-WORK-RECOVERY-1 · Render the workspace reading through Monitor and its actual drawer.
import React from 'react';
import { expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OverviewView } from '../../src/overview/Overview.jsx';
import { model, stamp } from '../../src/overview/model.js';
import { handoffReading } from '../../src/overview/useHandoffs.js';

const asOf = new Date().toISOString();
const subject = { workspace: 'test_monitor', project: 'docs', work: 'Review' };
const attempt = { assignment: 'peer', revision: 2, attempt: 'read-2' };
const item = {
  title: 'Review field mappings', subject, attempt, version: 5, state: 'held', responsible: 'Editor',
  nextAction: 'Check the source', checkAt: new Date(Date.now() - 900_000).toISOString(), reason: 'Missing signature',
  lastProgress: null, deliveredAt: asOf, jobMark: null, asOf,
  history: [
    { at: asOf, actor: 'Pat', op: 'submit', reason: 'Superseded', attempt: { ...attempt, revision: 1, attempt: 'read-1' }, evidence: 'old.md' },
    { at: asOf, actor: 'Alex', op: 'offer', reason: 'Second review', attempt },
    { at: asOf, actor: 'Editor', op: 'block', reason: 'Missing signature', evidence: 'check.md', attempt },
  ],
};
const data = model('Example', { asOf, sources: {}, efforts: [], waiting: [] }, null);
const reading = (...items) => handoffReading({ asOf, items }, subject.workspace);
const view = (handoffs, page = 'home') => <OverviewView data={data} page={page} handoffs={handoffs} />;

it('opens one scoped attempt, keeps history separate, shows a stale reading and restores the opener', () => {
  const { rerender } = render(view(reading(item)));
  const row = screen.getByRole('button', { name: /Review field mappings/ });
  for (const text of ['Held', 'Editor', 'Check the source', 'Overdue', stamp(item.checkAt)]) expect(row.textContent).toContain(text);
  row.focus();
  fireEvent.click(row);
  const detail = within(screen.getByRole('dialog', { name: 'Work handoff' }));
  for (const text of ['test_monitor', 'docs', 'Review', 'peer', 'read-2', 'Missing signature', 'check.md', 'No progress recorded']) {
    expect(detail.getByRole('article').textContent).toContain(text);
  }
  const timeline = detail.getByRole('list', { name: 'Attempt timeline' });
  expect(timeline.textContent).not.toContain('old.md');
  const events = timeline.querySelectorAll('summary');
  expect(events.length).toBe(2);
  fireEvent.click(events[0]);
  expect(events[0].parentElement.open).toBe(true);
  expect(detail.getByText('old.md')).toBeTruthy();
  rerender(view({ ...reading(item), stale: true }));
  expect(detail.getByRole('status').textContent).toMatch(/last reading/i);
  fireEvent.click(detail.getByLabelText('Close'));
  expect(document.activeElement).toBe(row);
});

it('never swaps a different project or revision into an open attempt on refresh', () => {
  const { rerender } = render(view(reading(item), 'work'));
  fireEvent.click(screen.getByRole('button', { name: /Review field mappings/ }));
  rerender(view(reading(
    { ...item, title: 'Other project', subject: { ...subject, project: 'other' } },
    { ...item, title: 'Successor', attempt: { ...attempt, revision: 3 } },
  ), 'work'));
  const detail = screen.getByRole('dialog');
  expect(detail.textContent).toContain('no longer current');
  expect(detail.textContent).not.toMatch(/Other project|Successor/);
});

it('hides empty readings and rejects mixed scopes', () => {
  render(view(reading()));
  expect(screen.queryByText(/handoffs/i)).toBeNull();
  expect(() => reading(item, { ...item, subject: { ...subject, workspace: 'different' } })).toThrow();
});

it('distinguishes delivery, acceptance and verification without inferring progress or a free worker', () => {
  const states = ['offered', 'accepted', 'active', 'uncertain', 'submitted', 'verified', 'retired'];
  const items = states.map((state) => ({
    ...item, state, reason: null, subject: { ...subject, work: state }, checkAt: null,
    history: [{ actor: 'Compose', at: asOf, op: 'delivered', attempt, reason: 'Transport receipt' }],
  }));
  render(view(reading(...items)));
  const panel = within(screen.getByRole('region', { name: 'Work handoffs' }));
  expect(panel.getByRole('button', { name: /Awaiting acceptance/ })).toBeTruthy();
  expect(panel.getByRole('button', { name: /Accepted/ })).toBeTruthy();
  expect(panel.queryByText('Verified')).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: 'Show all' }));
  for (const text of ['In progress', 'Uncertain', 'Awaiting verification', 'Verified', 'Retired']) {
    expect(panel.getByText(text)).toBeTruthy();
  }
  expect(panel.queryByText('Available')).toBeNull();
  fireEvent.click(panel.getByRole('button', { name: /Awaiting acceptance/ }));
  const detail = screen.getByRole('dialog');
  expect(detail.textContent).toContain('Delivered' + stamp(asOf));
  expect(detail.textContent).toContain('No progress recorded');
  expect(detail.textContent).toContain('No check scheduled');
});

it('shows delivery checks that need attention without claiming acceptance', () => {
  const offered = { ...item, state: 'offered', deliveredAt: null, reason: null };
  const data = handoffReading({ asOf, items: [offered], checkFailed: true }, subject.workspace);
  render(view(data));
  const panel = within(screen.getByRole('region', { name: 'Work handoffs' }));
  expect(panel.getByText(/handoff check failed/i)).toBeTruthy();
  expect(panel.getByText('Awaiting delivery')).toBeTruthy();
});

it('shows the intended reviewer and marks only evidenced milestones of the current attempt', () => {
  const offer = { ...item, state: 'offered', participant: 'Claude', responsible: 'Compose',
    nextAction: 'Confirm acceptance', reason: null, lastProgress: null, permission: 'review',
    history: [item.history[0], item.history[1], { attempt, op: 'delivered', actor: 'Compose', at: asOf }] };
  const { rerender } = render(view(reading(offer)));
  fireEvent.click(screen.getByRole('button', { name: /Review field mappings.*Claude/ }));
  const tracker = () => within(screen.getByRole('group', { name: 'Review milestones' }));
  expect(tracker().getByLabelText('Delivered, recorded')).toBeTruthy();
  expect(tracker().getByLabelText('Accepted, no record')).toBeTruthy();
  expect(tracker().getByLabelText('Returned, no record')).toBeTruthy();
  const returned = { ...offer, state: 'submitted', history: [...offer.history,
    { attempt, op: 'accept', actor: 'Claude', at: asOf }, { attempt, op: 'submit', actor: 'Claude', at: asOf }] };
  rerender(view(reading(returned)));
  expect(tracker().getByLabelText('Accepted, recorded')).toBeTruthy();
  expect(tracker().getByLabelText('Progress, no record')).toBeTruthy();
  expect(tracker().getByLabelText('Returned, recorded')).toBeTruthy();
  expect(tracker().getByLabelText('Verified, no record')).toBeTruthy();
})

it('offers editing on Work only and hides the entire editor when the reading becomes stale or leaves scope', () => {
  const active = { ...reading(), editor: true };
  const { rerender } = render(view(active));
  const find = () => screen.queryByRole('button', { name: 'Work relationships' });
  expect(find()).toBeNull();
  rerender(view({ ...active, stale: true }, 'work'));
  fireEvent.click(find());
  expect(screen.getByText('Refresh the workspace before editing.')).toBeTruthy();
  rerender(view(reading(), 'work'));
  expect(find()).toBeNull();
  expect(() => handoffReading({ workspace: 'other', asOf, items: [] }, subject.workspace)).toThrow();
});

it('times handoff intervals within one attempt and leaves absent or reversed timestamps unknown', () => {
  const deliveredAt = '2026-12-18T01:00:00Z';
  const review = { ...item, permission:'review', state:'verified', deliveredAt,
    history: [item.history[0], ...[['accept', '04'], ['progress', '12'], ['progress', '16'], ['submit','22'], ['verify','25']]
      .map(([op, m]) => ({ op, actor:'Editor', attempt, at:'2026-12-18T01:' + m + ':00Z' }))] };
  const {rerender} = render(view(reading(review)));
  fireEvent.click(screen.getByRole('button', { name: /Review field mappings/ }));
  const timing = () => within(screen.getByRole('group', {name:'Review intervals'}));
  for (const text of ['4 min','8 min','3 min']) expect(timing().getByText(text)).toBeTruthy();
  rerender(view(reading({...review, deliveredAt:asOf, history:review.history.filter(e=>e.op!=='progress')})));
  expect(timing().getAllByText('Unknown')).toHaveLength(2);
  expect(timing().getByText('3 min')).toBeTruthy();
});

it('keeps the last evidence of the worker after an inspection and names the worker of an assignment that executes', () => {
  const looked = { ...item, state: 'uncertain', permission: 'execute', participant: 'w3', history: [...item.history,
    { at: asOf, actor: 'compose', op: 'inspect', reason: null, evidence: 'work-journal:7', attempt }] };
  render(view(reading(looked), 'work'));
  const row = screen.getByRole('button', { name: /Review field mappings/ });
  expect(row.textContent).toContain('Worker w3');
  fireEvent.click(row);
  const value = (name) => screen.getByRole('dialog').querySelectorAll('dt').values().find((dt) => dt.textContent === name)?.nextSibling.textContent;
  expect(value('Last evidence')).toBe('check.md');
  expect(value('Worker')).toBe('w3');
});
