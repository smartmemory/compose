// COMP-WORK-RECOVERY-1 · Render the workspace reading through Monitor and its actual drawer.
import React from 'react';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import express from 'express';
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

it('finds by person and task across the whole workspace and returns to the same row after a refresh', () => {
  const active = { ...item, participant: 'Amal', permission: 'execute', state: 'active', history: [
    ...item.history.slice(0, 2),
    { actor: 'Amal', op: 'accept', attempt, at: asOf },
    { actor: 'Amal', op: 'progress', attempt, at: asOf, evidence: 'finding-1.md' },
    { actor: 'Amal', op: 'progress', attempt, at: asOf, evidence: 'finding-2.md' },
    { actor: 'Compose', op: 'inspect', attempt, at: asOf, evidence: 'work-journal:32' },
  ] };
  const other = { ...item, subject: { ...subject, work: 'E-2' }, title: 'Review a second project' };
  const { rerender } = render(view(reading(other, active)));
  const opener = screen.getByRole('button', { name: '2 handoffs' });
  fireEvent.click(opener);
  const picker = within(screen.getByRole('dialog', { name: 'Handoffs' }));
  const search = picker.getByRole('searchbox');
  expect(document.activeElement).toBe(search);
  fireEvent.change(search, { target: { value: 'Amal   FIELD' } });
  expect(picker.getByRole('status').textContent).toContain('1 of 2');
  const selected = picker.getByRole('button', { name: /Review field mappings/ });
  fireEvent.click(selected);
  const trail = screen.getByRole('group', { name: 'Handoff events' });
  expect(trail.textContent).toContain('Alex');
  expect(trail.textContent).toContain('Amal');
  expect(trail.textContent).not.toMatch(/Compose|Pat/);
  const reference = screen.getByText(/Only the reference/).parentNode;
  expect(reference.textContent).toContain('finding-2.md');
  expect(reference.textContent).not.toMatch(/old.md|finding-1|journal/);
  rerender(view({ ...reading(active, other), stale: true }));
  expect(screen.getByRole('button', { name: 'Last known · 2 handoffs' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Back' }));
  expect(document.activeElement).toBe(selected);
  expect(search.value).toBe('Amal   FIELD');
  fireEvent.change(search, { target: { value: 'missing task' } });
  expect(picker.getByText('No matching handoffs.')).toBeTruthy();
  fireEvent.click(picker.getByLabelText('Close'));
  expect(document.activeElement).toBe(opener);
});

it('does not show a successor or infer acceptance after the current assignment disappears', () => {
  const { rerender } = render(view(reading(item)));
  fireEvent.click(screen.getByRole('button', { name: '1 handoff' }));
  expect(screen.getByRole('group', { name: 'Handoff events' }).textContent).not.toContain('Accepted');
  rerender(view(reading({ ...item, title: 'New title', attempt: { ...attempt, revision: 3 } })));
  const detail = screen.getByRole('dialog');
  expect(detail.textContent).toContain('no longer current');
  expect(detail.textContent).not.toMatch(/check.md|New title/);
  rerender(view({ ...reading(), stale: true }));
  expect(screen.getByText('Handoffs unavailable')).toBeTruthy();
});

// Exercise the real journal and local GET. No wake, dispatch or external remote.
const load = createRequire(join(process.cwd(), 'package.json'));
const { workspace, author, refusal, result } = load('./test/helpers/work-execution-fixture.js');
const { attachWorkControlRoutes } = load('./server/work-control-routes.js');

async function monitoredWorkspace(t) {
  const w = workspace({ after: fn => t.onTestFinished(fn) });
  const app = express();
  const close = attachWorkControlRoutes(app, { root: w.root, intervalMs: 0 });
  const server = app.listen(Number(process.env.COMPOSE_HANDOFF_TEST_PORT ?? 0), '127.0.0.1');
  t.onTestFinished(async () => {
    close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  });
  await once(server, 'listening');
  async function read() {
    const before = w.journal();
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/work-control', {
      headers: { Connection: 'close' },
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(w.journal()).toBe(before);
    const wire = JSON.stringify(body);
    expect(wire).not.toMatch(/private-stop|s-lead|s-obs|tool-log\.txt|out-unconfirmed\.txt/);
    expect(wire).not.toContain(w.root);
    return handoffReading(body, w.name);
  }
  return { w, read };
}

it('shows an applicable workspace stop before Start and refreshes the same assignment after clearance', async t => {
  const { w, read } = await monitoredWorkspace(t);
  w.seed('ship-1');
  w.seed('ship-2');
  const workStop = w.stop('lead', { work: w.subject('ship-1') }, 'before-request');
  const initial = await read();
  expect(initial.items[0].executionHolds.humanStops).toBe(1);
  expect(initial.items[1]).not.toHaveProperty('executionHolds');
  w.clear('lead', workStop, 'resume');
  const request = w.request('ship-1', 'merge', 'first');
  w.request('ship-2', 'merge', 'sibling', { action: { lane: 'fast' } });
  const version = w.version('ship-1');
  const stop = w.stop('lead', { workspace: w.name, lane: 'example', step: 'merge', repositories: ['core'] },
    'scope', { reason: 'private-stop /private/notes.txt' });
  expect(w.as('lead').status('ship-1').view).toMatchObject({ nextAction: 'Start', state: 'accepted', version });
  const snapshot = await read();
  expect(snapshot.items[0]).toMatchObject({ nextAction: 'Wait for human clearance', state: 'accepted', version });
  expect(snapshot.items[0].executionHolds).toEqual({ humanStops: 1, toolRefusals: 0, unconfirmed: 0 });
  expect(JSON.stringify(snapshot)).not.toContain(request.issuedAttempt.attempt);
  expect(snapshot.items[1]).not.toHaveProperty('executionHolds');
  const { rerender } = render(view(snapshot));
  const panel = within(screen.getByRole('region', { name: 'Work handoffs' }));
  const row = panel.getByRole('button', { name: /ship-1/ });
  expect(row.textContent).toContain('Human stop');
  expect(row.textContent).not.toContain('Start');
  expect(panel.getByRole('button', { name: /ship-2/ }).textContent).toContain('Start');
  fireEvent.click(screen.getByRole('button', { name: '2 handoffs' }));
  const lookup = within(screen.getByRole('dialog', { name: 'Handoffs' }));
  fireEvent.change(lookup.getByRole('searchbox'), { target: { value: 'human stop accepted' } });
  expect(lookup.getByRole('status').textContent).toContain('1 of 2');
  fireEvent.click(lookup.getByRole('button', { name: /ship-1/ }));
  const detail = () => within(screen.getByRole('dialog', { name: 'Work handoff' })).getByRole('article').textContent;
  expect(detail()).toContain('Human stop');
  expect(detail()).toContain('Assignment · Accepted');
  expect(detail()).toContain('Wait for human clearance');
  expect(detail()).not.toContain('Start');
  w.clear('lead', stop, 'release');
  const cleared = await read();
  expect(cleared.items[0]).toMatchObject({ version, nextAction: 'Start', attempt: snapshot.items[0].attempt });
  expect(cleared.items[0]).not.toHaveProperty('executionHolds');
  rerender(view(cleared));
  expect(detail()).toContain('Start');
  expect(detail()).not.toContain('Human stop');
});

it('distinguishes changed targets, human stops, original outcomes, tool refusals and assignment blocks', async t => {
  const { w, read } = await monitoredWorkspace(t);
  w.seed('ship-1');
  w.request('ship-1', 'merge', 'core');
  w.stop('lead', { workspace: w.name, step: 'merge', repositories: ['core'] }, 'core-stop');
  expect((await read()).items[0].executionHolds.humanStops).toBe(1);
  w.request('ship-1', 'merge', 'web', { targets: { web: w.repos.webHead } });
  expect((await read()).items[0]).not.toHaveProperty('executionHolds');
  const first = w.request('ship-1', 'test', 'first');
  const refused = w.follow('observer', 'ship-1', first, 'refuse', refusal(w, first));
  const observe = status => w.follow('observer', 'ship-1', first, status, {
    op: 'observe_outcome', requestEvent: first.receipt.event, repository: 'core', result: result(w, status),
  });
  observe('unconfirmed');
  w.request('ship-1', 'test', 'another', { action: { lane: 'fast' } });
  w.block('ship-1', 'Needs separate review');
  const broad = w.stop('lead', { workspace: w.name }, 'broad');
  const narrow = w.stop('lead', { work: w.subject('ship-1') }, 'narrow');
  const { rerender } = render(view(await read()));
  fireEvent.click(screen.getByRole('button', { name: '1 handoff' }));
  const detail = () => screen.getByRole('dialog', { name: 'Work handoff' }).textContent;
  expect(detail()).toContain('2 human stops · Execution unconfirmed · Tool refusal');
  expect(detail()).toContain('Assignment · Held');
  expect(detail()).toContain('Needs separate review');
  w.clear('lead', narrow, 'release-work');
  rerender(view(await read()));
  expect(detail()).toContain('Human stop · Execution unconfirmed · Tool refusal');
  w.clear('lead', broad, 'release-workspace');
  rerender(view(await read()));
  expect(detail()).not.toContain('Human stop');
  expect(detail()).toContain('Check the original execution result');
  w.stop('lead', { workspace: w.name, lane: 'example', step: 'test' }, 'original-lane');
  rerender(view(await read()));
  expect(detail()).toContain('Human stop · Execution unconfirmed · Tool refusal');
  observe('succeeded');
  rerender(view(await read()));
  expect(detail()).not.toContain('Human stop');
  expect(detail()).not.toContain('Execution unconfirmed');
  expect(detail()).toContain('Review the tool refusal');
  author(w, 'J1');
  w.follow('lead', 'ship-1', first, 'release-tool', {
    op: 'clear_refusal', refusalEvent: refused.receipt.event, reason: 'Independent review',
  });
  const final = (await read()).items[0];
  expect(final).not.toHaveProperty('executionHolds');
  expect(final).toMatchObject({ state: 'held', reason: 'Needs separate review', nextAction: 'owner' });
});
