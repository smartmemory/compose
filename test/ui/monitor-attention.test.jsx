import React from 'react';
import { afterEach, it, expect } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { Attention } from '../../src/overview/ProjectAttention.jsx';
import { BlockedTasks } from '../../src/overview/TaskDecision.jsx';
import { model } from '../../src/overview/model.js';
import { personalReading } from '../../src/overview/monitor/personal.js';
import { questionUnit } from '../../src/lib/unitLabel.js';
import { readDecision } from '../../lib/decision-place.js';

afterEach(cleanup);
const question = { id: 'file', title: 'QUESTION: Which file?', src: 'owner-queue', version: '671',
  unit: 'BALANCE', effort: 'accounts', step: 'export' };
const p = { name: 'Export balances', unit: 'BALANCE', id: 'export', state: 'held',
  recorded: { run: 'test-run', step: 'file', number: 3, at: '2026-12-30T10:00:00Z' } };
const effort = { name: 'Monthly reporting', id: 'accounts', pieces: [p], state: 'held' };
const data = { decisions: [], efforts: [effort], asks: [] };
const approvals = { rows: [], unread: [] };
const reviews = Array.from({ length: 24 }, (_, i) => ({ key: 'review:' + i, kind: 'review' }));
const task = (change = {}, extra = {}) =>
  <BlockedTasks data={{ ...data, asks: [question], ...change }} workspaceId="ws" {...extra} />;

it('a project approval needs one response even with 24 Cadence follow-ups and unrelated approvals', () => {
  const work = { ...approvals, rows: [{ key: 'gate' }], followUps: reviews, other: [{ placement: 'elsewhere' }] };
  render(<Attention data={data} approvals={work} />);
  const item = screen.getByTestId('monitor-personal');
  expect(item.querySelector('strong').textContent).toBe('Needs you 1');
  expect(item.textContent).toContain('1 approval waiting');
  expect(item.textContent).toContain('24 Cadence follow-ups');
  expect(item.textContent).toContain('1 other approval');
  expect(screen.getByTestId('overview-held-steps').textContent).toBe('1 held step');
});

it('uses only the selected project to name a question, and requires an unambiguous record to link', () => {
  const film = { id: 'TEST-1', lane: 'studio', title: 'Render video' };
  const report = { ...film, lane: 'build', title: 'Publish report' };
  const reading = (units, changes) => ({ project: 'video', data: { units, projectLanes: ['studio'] }, ...changes });
  const task = (units, changes) => questionUnit('TEST-1', reading(units, changes), 'video');
  const bare = { code: 'TEST-1', link: false };
  expect(task([film])).toEqual({ ...bare, title: 'Render video', link: true });
  expect(task([report, film])).toEqual({ ...bare, title: 'Render video' });
  expect(task([film, report])).toEqual(task([report, film]));
  expect(task([film, film])).toEqual(bare);
  expect(task([report])).toEqual(bare);
  expect(task([film], { stale: true })).toEqual(bare);
  expect(task([film], { project: 'reports' })).toEqual(bare);
  expect(task([film], { partial: ['build'] })).toEqual({ ...bare, title: 'Render video' });
  expect(questionUnit('TEST-1', reading([film]), 'video', true)).toEqual(bare);
  expect(questionUnit('studio/TEST-1', reading([film]), 'video')).toMatchObject({ title: 'Render video' });
});

it('keeps a local question and approval while excluding a different project’s operations queue and holds', () => {
  const saved = { src: 'records', title: 'Which recording?', id: 'sound' };
  const merged = model('Video', { waiting: [question, saved], workElsewhere: true }, null);
  expect(merged.asks).toEqual([question, saved]);
  expect(merged.decisions).toEqual(['Which recording?']);
  const pending = { ...approvals, rows: [{ key: 'local-check' }], followUps: reviews };
  render(<Attention data={{ ...merged, efforts: [effort] }} approvals={pending} />);
  const item = screen.getByTestId('monitor-personal');
  expect(item.querySelector('strong').textContent).toBe('Needs you 2');
  expect(item.textContent).toContain('1 awaiting your decision');
  expect(item.textContent).toContain('1 approval waiting');
  expect(item.textContent).toContain('1 question in another project');
  expect(screen.queryByTestId('overview-held-steps')).toBeNull();
  expect(screen.queryByText(/held effort/)).toBeNull();
  const partial = model('Video', { waiting: [question], workElsewhere: true, sources: { asks: { ok: false } } }, null);
  expect(personalReading(partial, pending)).toMatchObject({ count: 1, partial: true });
});

it('distinguishes an empty personal inbox from an incomplete one with team work', () => {
  const view = (changes, error) => <Attention data={data} approvals={{ ...approvals, followUps: reviews, ...changes }} error={error} />;
  const { rerender } = render(view());
  expect(screen.getByText('No personal requests')).toBeTruthy();
  expect(screen.getByTestId('monitor-personal').textContent).toBe('24 Cadence follow-ups');
  rerender(view({ unread: ['workflow approvals'] }));
  expect(screen.queryByText('No personal requests')).toBeNull();
  expect(screen.getByTestId('monitor-personal').textContent).toContain('workflow approvals could not be read');
  rerender(view({}, 'Reading expired'));
  expect(screen.queryByText('No personal requests')).toBeNull();
  expect(screen.getByTestId('monitor-personal').textContent).toContain('24 Cadence follow-ups');
  expect(screen.getByTestId('monitor-personal').textContent).toContain('Last known');
});

it('reading, missing, and partial sources never give the same result as a verified zero', () => {
  expect(personalReading(data, null).checking).toBe(true);
  expect(personalReading({ ...data, decisions: undefined }, approvals).partial).toBe(true);
  expect(personalReading(data, { ...approvals, unplaced: [{}] }).partial).toBe(true);
  expect(personalReading({ ...data, decisions: ['Question'], asksUnread: true }, { ...approvals, rows: [{}] }))
    .toMatchObject({ partial: true, count: 2 });
  expect(personalReading(data, approvals)).toMatchObject({ partial: false, checking: false, count: 0 });
});

it('each question for an attempt has a separate link and additional questions expand in place', () => {
  const asks = [question, { ...question, title: 'Which report?', id: 'report' },
    { ...question, title: 'Which month?', id: 'date' }];
  const chosen = [];
  render(task({ asks }, { decide: (ask, step) => chosen.push([ask, step]) }));
  const waiting = within(screen.getByRole('region', { name: 'Tasks waiting on a decision' }));
  expect(waiting.getByRole('button').textContent).toContain('Monthly reporting · BALANCE · Attempt 3');
  const more = waiting.getByText('1 more question');
  expect(more.parentElement.open).toBe(false);
  fireEvent.click(more);
  const link = waiting.getByRole('link', { name: /Which month/ });
  const href = link.getAttribute('href');
  expect(readDecision(href)).toMatchObject({ workspace: 'ws', effort: 'accounts', id: 'date', step: 'export', number: '3', run: 'test-run' });
  expect(href).not.toContain('Which');
  fireEvent.click(link);
  expect(chosen).toEqual([[asks[2], p]]);
});

it.each([['failed refresh', {}, 'offline'], ['missing tasks', { effortsUnread: true }],
  ['incomplete queue', { asksUnread: true }], ['unversioned', { asks: [{ ...question, version: null }] }],
  ['another active match', { efforts: [effort, { ...effort, id: 'second' }] }]])(
  '%s leaves task inspection available without a direct reply link', (_, changes, error) => {
    render(task(changes, { decide: () => {}, error }));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('button').textContent).toContain('View task');
  });

it('a conflicting match with a cached step never appears as a bound question as well', () => {
  render(task({ asks: [{ ...question, matchCount: 2 }] }, { decide: () => {} }));
  expect(screen.getByRole('region', { name: 'Questions without a unique task' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Tasks waiting on a decision' })).toBeNull();
  expect(screen.queryByRole('link')).toBeNull();
});

it('shows only confirmed project dependencies beside the exact open question', () => {
  const input = { id: 'A:OUT-1', project: 'A', product: 'A', code: 'OUT-1', title: 'Export balances', status: 'IN_PROGRESS', depends_on: [] };
  const target = { ...input, id: 'A:NOTE-2', code: 'NOTE-2', title: 'Release notes', depends_on: [input.id] };
  const record = { unit: { id: p.unit, lane: 'finance', state: 'held' }, features: [input.id] };
  const view = ({ error, stale, partial, conflict, row, source, units, plan, fields } = {}) => task(fields, {
    error,
    read: { available: true, partial, stale, records: units ?? [{ ...record, ...row }] },
    roadmap: { status: 'ready', error: conflict, features: [input, { ...target, ...source }], ...plan },
  });
  const page = render(view());
  const waiting = screen.getByRole('region', { name: 'Tasks waiting on a decision' });
  expect(waiting.textContent).toContain('Needed for Release notes');
  for (const state of [
    { error: 'unread' }, { stale: true }, { partial: true }, { conflict: 'offline' }, { plan: { status: 'reading' } },
    { row: { features: [] } }, { row: { multipleLanes: true } }, { row: { duplicate: true } }, { units: [] },
    { row: { unit: { ...record.unit, project: 'other' } } }, { row: { unit: { ...record.unit, state: 'landed' } } },
    { fields: { efforts: [{ ...effort, pieces: [p, { ...p, id: 'another', lane: 'test' }] }] } },
    { source: { status: 'COMPLETE' } }, { source: { review: ['uncertain'] } }, { fields: { effortsUnread: true } },
    { fields: { efforts: [{ ...effort, pieces: [{ ...p, lane: 'another' }] }] } },
  ]) {
    page.rerender(view(state));
    expect(waiting.textContent).not.toContain('Release notes');
    expect(waiting.textContent).toContain('Which file?');
  }
  page.rerender(view());
  expect(waiting.textContent).toContain('Needed for Release notes');
});
