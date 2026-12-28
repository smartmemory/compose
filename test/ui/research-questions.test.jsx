/**
 * COMP-ROOM-IDEAS, 2.0 row R02: in the Ideas room a person starts from a question without an idea, attaches an observation
 * and a document with their limits, edits the finding, keeps what is open, captures an idea and compares two within the
 * question. The real routes; only the origin of the requests is stubbed.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { openWindow } from '../helpers/research-window.js';
import { setRemoteMode } from '../../src/lib/wsUrl.js';

let workspace = null;
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: workspace } }) }));
const wait = { timeout: 15000 };
let page, project, IdeaboxView, useIdeaboxStore;

beforeEach(async () => {
  page = await openWindow();
  project = page.project;
  workspace = project.id;
  ({ useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js'));
  ({ default: IdeaboxView } = await import('../../src/components/vision/IdeaboxView.jsx'));
  await act(() => useIdeaboxStore.getState().resetForProject());
});
afterEach(async () => { cleanup(); await page.close(); });

const type = (label, value, at = screen) => fireEvent.change(at.getByLabelText(label), { target: { value } });
const press = (name, at = screen) => fireEvent.click(at.getByRole('button', { name }));
const pressed = async (name) => fireEvent.click(await screen.findByRole('button', { name }, wait));
const shown = (text) => screen.findByText(text, {}, wait);
const save = (name) => fireEvent.submit(screen.getByRole('form', { name }));
const closed = (name) => waitFor(() => expect(screen.queryByRole('form', { name })).toBeNull(), wait);
const stored = async () => (await page.get('/api/research')).questions;
const reopen = async () => { cleanup(); render(<IdeaboxView />); };

async function ask(text = 'Why do planners retype the file?') {
  render(<IdeaboxView />);
  await pressed('Questions');
  await pressed('New question');
  type('What do you want to find out?', text);
  type(/Your name/, 'Mira');
  save('New question');
  await screen.findByRole('heading', { name: text }, wait);
}

async function attach({ source, name, shows, limits }) {
  press('＋ Add evidence');
  type('Where it comes from', source);
  if (source === 'observation') { await screen.findByRole('option', { name: /240 rows/ }, wait); type('Observation', name); }
  if (source === 'document') type('Document', name);
  type('What it shows', shows);
  if (limits) type('What it does not show', limits);
  save('New evidence');
  await closed('New evidence');
}

it('starts from a question alone, attaches an observation and a document with limits, opens a source and comes back', async () => {
  await ask();
  expect(screen.getByText(/A question does not need one/)).toBeTruthy();
  await attach({ source: 'observation', name: project.observation, shows: 'The heading is missing', limits: 'One planner only' });
  await attach({ source: 'document', name: project.interview, shows: 'One row for each order was expected' });
  const pieces = [...document.querySelectorAll('[data-evidence]')];
  expect(pieces.map((piece) => piece.dataset.evidence)).toEqual(['observation', 'document']);
  expect(pieces[0].textContent).toContain('Does not show: One planner only');
  expect(pieces[1].textContent).toContain('Nobody wrote down what it does not show.');

  press('Open source', within(pieces[1]));
  await shown(/one row for each open order/);
  expect(screen.getByText('Attached because: One row for each order was expected')).toBeTruthy();
  press('‹ Back to the question');
  await waitFor(() => expect(document.activeElement.dataset.evidence).toBe('document'), wait);
  press('Open source', within(document.querySelector('[data-evidence="observation"]')));
  await shown('The file had 240 rows and no heading');
  expect(screen.getByRole('link', { name: 'RD-4' }).getAttribute('href')).toContain('rm_item=RD-4');
  await act(async () => { history.back(); });
  await waitFor(() => expect(document.querySelectorAll('[data-evidence]')).toHaveLength(2), wait);

  press('Correct', within(document.querySelector('[data-evidence="document"]')));
  type('What it does not show', 'What sales needs');
  save('Correct this evidence');
  await shown('Does not show: What sales needs');
  await page.get('/test/change');
  await reopen();
  await shown('This document has changed since.');
  expect((await stored())[0].ideas).toEqual([]);
});

it('edits a finding, keeps the earlier one and what is still open, also after it is closed', async () => {
  await ask();
  const write = async (action, title, label, value) => {
    press(action + ': ' + title);
    type(label, value);
    save(title);
    await closed(title);
  };
  await write('Write', 'Working finding', 'What it looks like so far', 'They need a heading');
  await write('Edit', 'Working finding', 'What it looks like so far', 'They need a heading and a date');
  await shown('Earlier findings (1)');
  press('＋ Add an open point');
  type('What is not known yet', 'Does it matter outside the warehouse?');
  save('Still open');
  await waitFor(() => expect(document.querySelector('[data-open-point="open"]')).toBeTruthy(), wait);
  await write('Write', 'Next test', 'What to try next', 'Ask two more planners');
  press('Close this question');
  expect(screen.getByText(/1 point still open/)).toBeTruthy();
  type('Reason', 'Enough for now');
  save('Close this question');
  await shown(/Reason: Enough for now/);
  await reopen();
  await shown('Does it matter outside the warehouse?');
  expect(document.querySelector('[data-open-point]').textContent).toContain('Still open');
  expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull();
  expect(screen.getByText('They need a heading and a date')).toBeTruthy();
});

it('captures an idea, links another and compares only these two, then goes back to the question', async () => {
  await ask();
  press('＋ Capture idea');
  type('Idea title', 'Print the date on top');
  save('New idea');
  await screen.findByRole('button', { name: 'Print the date on top' }, wait);
  type('Existing idea', project.ideas[0]);
  press('Link this idea');
  await screen.findByRole('button', { name: 'Export the open rows' }, wait);
  press('Compare these ideas');
  await shown('Impact by effort');
  const matrix = () => document.body.textContent;
  await waitFor(() => { expect(matrix()).toContain('Print the date on top'); expect(matrix()).toContain('Export the open rows'); }, wait);
  expect(matrix()).not.toContain('Mail the open rows');
  type('Compare', '');
  await waitFor(() => expect(matrix()).toContain('Mail the open rows'), wait);
  type('Compare', (await stored())[0].id);
  await waitFor(() => expect(matrix()).not.toContain('Mail the open rows'), wait);
  press('‹ Back to the question');
  await screen.findByRole('heading', { name: 'Why do planners retype the file?' }, wait);
  expect((await stored())[0].ideas).toHaveLength(2);
});

it('saves a question once after a lost answer, and shows no questions on a phone', async () => {
  render(<IdeaboxView />);
  await pressed('Questions');
  await pressed('New question');
  type('What do you want to find out?', 'Why?');
  page.drop = true;
  save('New question');
  await screen.findByRole('alert', {}, wait);
  expect(screen.getByLabelText('What do you want to find out?').value).toBe('Why?');
  save('New question');
  await screen.findByRole('heading', { name: 'Why?' }, wait);
  expect(await stored()).toHaveLength(1);
  setRemoteMode(true);
  await reopen();
  await screen.findAllByText('Export the open rows', {}, wait);
  expect(screen.queryByRole('button', { name: 'Questions' })).toBeNull();
});

it('reaches the questions while the source review is open, and goes back to it', async () => {
  const served = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    const response = await served(url, options);
    if (new URL(url, location.href).pathname !== '/api/ideabox' || (options?.method ?? 'GET') !== 'GET') return response;
    const row = { id: 'IDEA-1', ids: ['IDEA-1'], title: 'First', section: 'Ideas', line: 2 };
    return Response.json({ ...(await response.json()), ideas: [], killed: [],
      sourceReview: { revision: 'r1', rows: [row], distinct: 1, repeated: 0, blocked: false } });
  };
  await act(() => useIdeaboxStore.getState().hydrate());
  render(<IdeaboxView />);
  await screen.findByRole('region', { name: 'Ideabox source' }, wait);
  press('Questions');
  await pressed('New question');
  type('What do you want to find out?', 'Why now?');
  save('New question');
  await screen.findByRole('heading', { name: 'Why now?' }, wait);
  press('‹ Back to the source review');
  expect(screen.getByRole('region', { name: 'Ideabox source' })).toBeTruthy();
});
