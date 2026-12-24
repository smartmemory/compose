/**
 * What a session is for (COMP-ROOM-PROJECT B-SE1, B-SE2): project, work with its title, and the attempt, or why it is
 * tied to nothing. Earlier sessions come from the stored history, the ones without work included.
 */
import React from 'react';
import { it, expect, afterEach, vi } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import SessionsView from '../../src/components/vision/SessionsView.jsx';
import ContextSessionsTable from '../../src/components/vision/ContextSessionsTable.jsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const item = { id: 'i-1', title: 'ACC-16', record: { title: 'Access checker' }, lifecycle: { featureCode: 'ACC-16' } };
const live = [
  { id: 's-1', status: 'active', agent: 'claude', startedAt: '2026-12-24T03:00:00.000Z', project: 'Northwind', featureCode: 'ACC-16', featureItemId: 'i-1', attemptId: 'try-1', unresolved: null },
  { id: 's-2', status: 'completed', agent: 'claude', startedAt: '2026-12-24T02:00:00.000Z', project: null, featureCode: null, attemptId: null, unresolved: 'none_recorded' },
  { id: 's-3', status: 'completed', agent: 'claude', startedAt: '2026-12-24T01:00:00.000Z', project: 'Northwind', featureCode: null, startedFor: 'GONE-1', unresolved: 'not_in_project' },
];
const history = [live[2], { id: 's-0', startedAt: '2026-11-01T01:00:00.000Z', endedAt: '2026-11-01T02:00:00.000Z', project: null, featureCode: null, attemptId: null, unresolved: 'none_recorded', items: { a: { reads: 2, writes: 1, summaries: [{ summary: 'Read the export' }] } }, errors: [] }];
const serve = (answer, status = 200) => vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).includes('/api/session/history')
  ? new Response(JSON.stringify(answer), { status }) : new Response('{}', { status: 503 }))));
const rows = () => screen.getAllByTestId('session-row').map((r) => r.textContent);

it('a row names project, work with title and code, and its attempt', () => {
  serve({});
  render(<SessionsView confirmed sessions={live} items={[item]} onSelectItem={() => {}} />);
  const [first, second, third] = rows();
  expect(first).toContain('Northwind');
  expect(first).toContain('Access checker');
  expect(first).toContain('ACC-16');
  expect(first).toContain('Attempt · try-1');
  expect(second).toContain('Project unknown');
  expect(second).toContain('No feature recorded');
  expect(second).toContain('Attempt · Not recorded');
  expect(third).toContain('Started for GONE-1, which is not in this project');
});

it('shows only the sessions tied to no work', () => {
  serve({});
  render(<SessionsView confirmed sessions={live} items={[item]} />);
  fireEvent.change(screen.getByLabelText('Work'), { target: { value: 'none' } });
  expect(rows()).toHaveLength(2);
});

it('finds a session by the title of its work and by its project', () => {
  serve({});
  render(<SessionsView confirmed sessions={live} items={[item]} />);
  fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value: 'access check' } });
  expect(rows()).toHaveLength(1);
  fireEvent.change(screen.getByPlaceholderText('Search…'), { target: { value: 'northwind' } });
  expect(rows()).toHaveLength(2);
});

it('earlier sessions are added once each, with what they stored', async () => {
  serve({ sessions: history });
  render(<SessionsView confirmed sessions={live} items={[item]} />);
  fireEvent.click(screen.getByText('Show earlier sessions'));
  const row = (await screen.findByText('Read the export')).closest('[data-testid=session-row]');
  expect(rows()).toHaveLength(4);
  expect(within(row).getByTitle('reads').textContent).toContain('2');
});

it('says when the earlier sessions could not be read', async () => {
  serve({ error: 'damaged' }, 500);
  render(<SessionsView confirmed sessions={live} items={[item]} />);
  fireEvent.click(screen.getByText('Show earlier sessions'));
  expect((await screen.findByRole('alert')).textContent).toContain('Could not load earlier sessions');
  expect(rows()).toHaveLength(3);
});

it('the sessions of one work name project and attempt', async () => {
  serve({ sessions: [{ ...live[0], source: 'claude' }, { ...live[1], source: 'old' }] });
  render(<ContextSessionsTable featureCode="ACC-16" />);
  fireEvent.click(await screen.findByText('claude'));
  expect(screen.getByTestId('context-session-detail').textContent).toContain('Project Northwind · Attempt try-1');
  fireEvent.click(screen.getByText('old'));
  expect(screen.getByTestId('context-session-detail').textContent).toContain('Project unknown · Attempt not recorded');
});
