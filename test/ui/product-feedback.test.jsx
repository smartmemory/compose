/**
 * COMP-ROOM-LEARNING, row B-FB: a person writes down what a user saw, finds it by release and feature, and corrects it.
 * The real route over a disposable project; only the origin of the requests is stubbed.
 */
import React from 'react';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { FeatureFeedback, Observations } from '../../src/components/cockpit/process/ProductFeedback.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';

const local = createRequire(join(process.cwd(), 'package.json'));
const { INTERVIEW, interview, observationProject, serve, TOKEN } = local('./test/helpers/observation-project.js');
const original = globalThis.fetch;
const wait = { timeout: 15000 };
let project, host, drop;

beforeEach(async () => {
  vi.stubEnv('COMPOSE_API_TOKEN', TOKEN);
  project = observationProject();
  host = await serve(project);
  drop = false;
  globalThis.fetch = async (url, options) => {
    const response = await original(new URL(url, host.origin).href, options);
    if (drop && options?.method === 'POST') { drop = false; throw new TypeError('connection lost'); }
    return response;
  };
  setWorkspaceId(project.id);
  setSensitiveToken(TOKEN);
});
afterEach(() => { cleanup(); globalThis.fetch = original; setWorkspaceId(null); setSensitiveToken(null); host.close(); project.remove(); vi.unstubAllEnvs(); });

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const rows = () => [...document.querySelectorAll('[data-observation]')];
const stored = async () => (await host.get()).body.observations;
const written = (n) => waitFor(() => expect(rows()).toHaveLength(n), wait);

it('writes an observation down and shows date, release, expected, what happened and the source', async () => {
  render(<Observations id="example" />);
  await screen.findByText('Nobody has written down what a user saw.', {}, wait);
  press('Add observation');
  type('Feature', 'RD-4');
  type(/Who saw it/, 'Warehouse planner');
  type('Date it was seen', '2026-12-20');
  type(/Release they used/, 'v1.2.0');
  type('What was expected', 'One row for each open order');
  type('What happened', 'The file had no heading');
  type(/File in the project/, INTERVIEW);
  press('Save');
  await written(1);
  const row = within(rows()[0]);
  expect(rows()[0].textContent).toMatch(/20.*2026|2026.*20/);
  expect(rows()[0].textContent).toContain('Warehouse planner');
  expect(rows()[0].textContent).toContain('Release v1.2.0, found in this project');
  expect(row.getByText('Expected').nextSibling.textContent).toBe('One row for each open order');
  expect(row.getByText('What happened').nextSibling.textContent).toBe('The file had no heading');
  expect(row.getByRole('link', { name: 'RD-4' }).getAttribute('href')).toContain('rm_item=RD-4');
  expect(rows()[0].textContent).not.toContain('docs/');
  expect(screen.queryByRole('form')).toBeNull();
  press('Read rd-4.md');
  expect((await screen.findByRole('region', { name: 'rd-4.md' }, wait)).textContent).toContain('one row for each open order');
  project.put(INTERVIEW, 'Exchanged');
  press('Close rd-4.md');
  press('Read rd-4.md');
  await screen.findByText(/has changed since/, {}, wait);
});

it('corrects an observation and keeps the earlier text', async () => {
  await host.post(interview());
  render(<Observations id="example" />);
  await written(1);
  press('Correct');
  type('What happened', 'The file had 24 rows');
  type(/Why it is corrected/, 'Misheard the number');
  press('Save');
  await screen.findByText('Earlier text (1)', {}, wait);
  expect(rows()).toHaveLength(1);
  const earlier = rows()[0].querySelector('details').textContent;
  expect(earlier).toContain('240 rows');
  expect(earlier).toContain('Misheard the number');
});

it('says what is not confirmed and unknown, and filters by release and feature', async () => {
  await host.post(interview({ happened: 'First' }));
  await host.post(interview({ happened: 'Second', release: '9.9.9', feature: 'RD-5' }));
  await host.post(interview({ happened: 'Third', release: '', expected: '' }));
  render(<Observations id="example" />);
  await written(3);
  const text = (word) => rows().find((row) => row.textContent.includes(word)).textContent;
  expect(text('Second')).toContain('Compose cannot confirm this release');
  expect(text('Third')).toContain('Release unknown');
  expect(text('Third')).toContain('Not recorded');
  type('Release', '=9.9.9');
  expect(rows().map((row) => row.textContent.includes('Second'))).toEqual([true]);
  screen.getByText('1 of 3 shown');
  type('Release', 'all');
  type('Feature', '=RD-4');
  expect(rows()).toHaveLength(2);
});

it('shows on the page of a feature only what was seen of it, and adds to it', async () => {
  await host.post(interview({ feature: 'RD-5', happened: 'Elsewhere' }));
  render(<FeatureFeedback workspace="example" feature="RD-4" />);
  await screen.findByText('Nobody has written down what a user saw of this feature.', {}, wait);
  press('Add observation');
  expect(screen.queryByLabelText('Feature')).toBeNull();
  type(/Who saw it/, 'Planner');
  type('What happened', 'Seen here');
  press('Save');
  await written(1);
  expect((await stored()).find((row) => row.happened === 'Seen here').feature).toBe('RD-4');
});

it('keeps what was typed when the save is refused, and saves once after a lost answer', async () => {
  render(<Observations id="example" />);
  await screen.findByText('Nobody has written down what a user saw.', {}, wait);
  press('Add observation');
  type('Feature', 'RD-99');
  type(/Who saw it/, 'Planner');
  type('What happened', 'Typed once');
  press('Save');
  expect((await screen.findByRole('alert', {}, wait)).textContent).toContain('no feature RD-99');
  expect(screen.getByLabelText('What happened').value).toBe('Typed once');
  type('Feature', 'RD-4');
  drop = true;
  press('Save');
  await screen.findByText(/not known whether this was saved/, {}, wait);
  press('Save');
  await written(1);
  expect(await stored()).toHaveLength(1);
});

it('a correction made elsewhere is said, and the typed text survives reading again', async () => {
  await host.post(interview());
  render(<Observations id="example" />);
  await written(1);
  press('Correct');
  type('What happened', 'My version');
  const [{ id }] = await stored();
  await host.post({ ...interview({ happened: 'Their version' }), action: 'correct', id });
  press('Save');
  await screen.findByText(/changed since/, {}, wait);
  press('Read it again');
  await waitFor(() => expect(rows()[0].textContent).toContain('Their version'), wait);
  expect(screen.getByLabelText('What happened').value).toBe('My version');
  press('Save');
  await screen.findByText('Earlier text (2)', {}, wait);
});

it('says when the record cannot be read, and never shows another project', async () => {
  await host.post(interview());
  project.put('.compose/data/records.json', '{broken');
  render(<Observations id="example" />);
  expect((await screen.findByRole('alert', {}, wait)).textContent).toContain('cannot be read');
  expect(screen.queryByText(/Nobody has written/)).toBeNull();
  cleanup();
  render(<Observations id="another" />);
  await screen.findByRole('alert', {}, wait);
  expect(rows()).toHaveLength(0);
});
