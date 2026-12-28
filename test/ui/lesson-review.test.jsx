/**
 * COMP-ROOM-LEARNING, rows B-LD, B-LE, B-LO, B-LG, 066: one lesson in one place, and what a person can do with it.
 * The real route over a disposable Stratum store; only the origin of the requests is stubbed.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { History, WorkspaceLessons } from '../../src/components/cockpit/process/LessonHistory.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const local = createRequire(join(process.cwd(), 'package.json'));
const { reviewStore, tooOld } = local('./test/helpers/lesson-review.js');
const original = globalThis.fetch;
const wait = { timeout: 15000 };
let store, server, origin;

beforeAll(async () => {
  if (tooOld) return;
  store = reviewStore();
  for (const [key, value] of Object.entries({ ...store.env, COMPOSE_API_TOKEN: 'test-token' })) vi.stubEnv(key, value);
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.workspace = { root: store.root, id: 'test-history' }; next(); });
  local('./server/lesson-evidence.js').attachLessonEvidence(app);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
}, 60000);
afterAll(() => { vi.unstubAllEnvs(); server?.closeAllConnections(); server?.close(); store?.remove(); });
afterEach(() => { cleanup(); setWorkspaceId(null); setSensitiveToken(null); globalThis.fetch = original; });

async function open() {
  globalThis.fetch = (url, options) => original(new URL(url, origin).href, options);
  setWorkspaceId('test-history');
  setSensitiveToken('test-token');
  const { container } = render(<WorkspaceLessons name="Example" id="test-history" />);
  fireEvent.click(screen.getByText('Load lesson history'));
  await screen.findByText('Has the guidance been used?', {}, wait);
  return container.querySelector('[data-lesson]');
}
const part = (name) => within(screen.getByRole('region', { name }));
const reason = (text) => fireEvent.change(screen.getByLabelText('Reason'), { target: { value: text } });

it.skipIf(tooOld)('shows evidence, texts, comparison group, missing follow-up and review state in one place', async () => {
  const lesson = await open();
  const summary = lesson.querySelector('summary').textContent;
  expect(summary).toContain('In the project guidance');
  expect(summary).toContain('The failure was seen 3 times in 3 runs of this project');
  expect(summary).toMatch(/Review overdue since/);

  const missing = part('Still missing');
  expect(missing.getByText(/The review was due on .* and has not been done/)).toBeTruthy();
  expect(missing.queryByText('The text in use is not the one that was approved.')).toBeNull(); // the same words
  expect(missing.getByText('Whether it was used is not known for 3 of 4 offers.')).toBeTruthy();
  expect(missing.getByText('There are too few known results to compare.')).toBeTruthy();

  const proposal = part('Proposal and review');
  expect(proposal.getByText('The plan step answered with a word the check does not know.')).toBeTruthy();
  expect(proposal.getByText(/Step plan of plan_work, and other steps that answer in the same form, in this project/)).toBeTruthy();
  expect(proposal.getByText('The plan step passes on its first try.')).toBeTruthy();
  expect(proposal.getByText(/^Approved .*by a person in Compose\. Clear and small\.$/)).toBeTruthy();

  expect(part('Has the guidance been used?').getByText('Use reported').nextSibling.textContent).toBe('1');
  const texts = part('Texts of this lesson');
  expect(texts.getAllByText(/^Text \d · /)).toHaveLength(2);
  const [, firstText] = texts.getAllByText(/^Text \d · /).map((node) => within(node.closest('details')));
  for (const id of [store.ids.used, store.ids.silent, store.ids.failed]) expect(firstText.getAllByText(id)).toHaveLength(1);
  expect(texts.getByText('The same words as text 1, written again from later observations.')).toBeTruthy();
  expect(screen.queryByText(/Check coverage before comparing/)).toBeNull();
  expect(firstText.queryByText(store.ids.late)).toBeNull();
  expect(firstText.getAllByText(/The step reported that it followed this text/)).toHaveLength(1);
  expect(firstText.getAllByText('Whether the text was used is not known.')).toHaveLength(2);

  const group = within(firstText.getByRole('region', { name: 'Runs without the lesson' }));
  expect(group.getByRole('row', { name: 'Got this text 3 2 1 0' })).toBeTruthy();
  expect(group.getByRole('row', { name: 'Did not get it 2 1 1 0' })).toBeTruthy();
  expect(group.getByText('Too few to compare.')).toBeTruthy();
  expect(group.getByText(/do not show that the lesson caused a result/)).toBeTruthy();
  expect(lesson.textContent).not.toContain(store.root);
}, 60000);

it.skipIf(tooOld)('says in plain words when this window may not change a lesson, and saves nothing', async () => {
  await open();
  setSensitiveToken('not-the-token');
  reason('Still useful.');
  fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
  expect((await screen.findByRole('alert', {}, wait)).textContent).toBe('Nothing was saved: this window may not change lessons. Open Compose in a browser on the computer it runs on.');
  expect(screen.getByLabelText('Reason').value).toBe('Still useful.');
  expect(screen.queryByText(/Review done/)).toBeNull();
}, 60000);

it.skipIf(tooOld)('reviews, proposes, approves and withdraws, and keeps every step as its own entry', async () => {
  await open();
  expect(screen.getByRole('button', { name: 'Keep' }).disabled).toBe(true);
  reason('Still useful.');
  fireEvent.click(screen.getByRole('button', { name: 'Keep' }));
  await waitFor(() => expect(screen.getAllByText(/Review done: kept/).length).toBeGreaterThan(0), wait);

  fireEvent.click(screen.getByRole('button', { name: 'Propose again' }));
  const form = within(screen.getByRole('form', { name: 'Propose this text' }));
  fireEvent.change(form.getByLabelText('Why'), { target: { value: 'New words were seen.' } });
  fireEvent.change(form.getByLabelText('How will you judge it?'), { target: { value: 'No third word.' } });
  fireEvent.change(form.getByLabelText('Review date'), { target: { value: '2099-01-31' } });
  fireEvent.click(form.getByRole('button', { name: 'Propose' }));
  await waitFor(() => expect(screen.getAllByText('Waiting for a decision').length).toBeGreaterThan(0), wait);
  expect(screen.queryByRole('form')).toBeNull();

  reason('Go.');
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
  await waitFor(() => expect(screen.getAllByText(/^Review on .*2099/).length).toBeGreaterThan(0), wait);
  reason('Not needed any more.');
  fireEvent.click(screen.getByRole('button', { name: 'Withdraw' }));
  await screen.findByText(/No longer offered/, {}, wait);
  expect(screen.queryByRole('button', { name: /Propose/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Take it up again' })).toBeTruthy();

  const story = part('What happened').getAllByRole('listitem').map((li) => li.querySelector('strong').textContent);
  expect(story).toEqual(['Withdrawn', 'Approved · text 2', 'Proposed · text 2', 'Looked at and kept', 'Added to the project guidance · text 2', 'Added to the project guidance · text 1', 'Approved · text 1', 'Proposed · text 1']);
  expect(part('Has the guidance been used?').getByText('Offered').nextSibling.textContent).toBe('4');
}, 90000);

it.skipIf(tooOld)('says that somebody else was faster and reads the lesson again', async () => {
  await open();
  const send = globalThis.fetch;
  globalThis.fetch = (url, options) => (options?.method === 'POST' ? Promise.resolve(new Response(
    JSON.stringify({ error: 'This lesson has changed since you opened it. Read it again, then decide.' }), { status: 409 })) : send(url, options));
  reason('x');
  fireEvent.click(screen.getByRole('button', { name: 'Take it up again' }));
  expect((await screen.findByRole('alert')).textContent).toContain('has changed since you opened it');
  expect(screen.getByLabelText('Reason').value).toBe('x');
  fireEvent.click(screen.getByRole('button', { name: 'Read it again' }));
  await waitFor(() => expect(screen.queryByText('Reading saved lessons…')).toBeNull(), wait);
}, 60000);

it('names what an older Stratum cannot record and offers no action', () => {
  const revision = { revisionId: 'a'.repeat(64), clusterId: 'c'.repeat(64), flow: 'plan', claim: 'It failed', guidance: 'Check it', activeReceipt: null, origins: [] };
  render(<History onChanged={() => {}} reading={{ revisions: [revision], decisions: [], offers: [], issues: [], deliver: true, inline: false }} />);
  expect(screen.getByRole('note').textContent).toMatch(/installed Stratum is too old/);
  for (const name of ['Proposal and review', 'Still missing']) expect(screen.queryByRole('region', { name })).toBeNull();
  expect(screen.getByText('Use reported').nextSibling.textContent).toBe('—');
  expect(screen.queryByRole('button', { name: /Propose|Withdraw|Keep/ })).toBeNull();
});
