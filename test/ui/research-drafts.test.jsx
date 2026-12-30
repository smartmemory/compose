/**
 * COMP-ROOM-IDEAS, 2.0 row R03: a planning draft is started from an idea, edited and opened again in the roadmap without a
 * change to it. It gets a target and prerequisites or none, one confirmation makes one work item, and that item leads back
 * to the question. The real routes; only the origin of the requests is stubbed.
 */
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { openWindow } from '../helpers/research-window.js';
import { setRemoteMode } from '../../src/lib/wsUrl.js';
import RoadmapReader from '../../src/components/roadmap/reader/RoadmapReader.jsx';

let workspace = null;
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: workspace } }) }));
const wait = { timeout: 15000 };
let page, project, question;

beforeEach(async () => {
  page = await openWindow();
  project = page.project;
  workspace = project.id;
  const change = async (body) => (await page.post('/api/research/questions', body)).id;
  question = await change({ action: 'ask', text: 'Why do planners retype the file?' });
  for (const idea of project.ideas) await change({ action: 'link', id: question, idea });
  await change({ action: 'evidence', id: question, source: 'observation', name: project.observation, shows: 'The heading is missing', limits: 'One planner only' });
  await change({ action: 'finding', id: question, of: null, text: 'They need a heading' });
  await change({ action: 'unresolved', id: question, text: 'Does it matter outside the warehouse?' });
});
afterEach(async () => { cleanup(); await page.close(); });

const type = (label, value, at = screen) => fireEvent.change(at.getByLabelText(label), { target: { value } });
const press = (name, at = screen) => fireEvent.click(at.getByRole('button', { name }));
const pressed = async (name) => fireEvent.click(await screen.findByRole('button', { name }, wait));
const save = (name) => fireEvent.submit(screen.getByRole('form', { name }));
const drafts = async () => (await page.get('/api/research')).drafts;
const features = async () => (await page.get('/api/roadmap/reader')).features;
const ideas = async () => (await page.get('/api/ideabox')).ideas;
const form = () => screen.findByLabelText('Required for', {}, wait);
const openPlan = (query) => { cleanup(); history.replaceState(null, '', '/?' + new URLSearchParams({ view: 'roadmap-map', rm: project.id, ...query })); render(<RoadmapReader workspace={project.id} />); };

const words = { title: 'Export with a heading', outcome: null, rationale: 'They need a heading', alternatives: [], uncertainty: null, evidence: [], check: 'Nobody retypes it' };
const drafted = async (more) => (await page.post('/api/research/drafts', { action: 'start', idea: project.ideas[0], question, ...words, ...more })).id;

it('starts a draft from the question with what is known, edits it in the roadmap and finds it again', async () => {
  const before = [await features(), await ideas()];
  const { useIdeaboxStore } = await import('../../src/components/vision/useIdeaboxStore.js');
  const { default: IdeaboxView } = await import('../../src/components/vision/IdeaboxView.jsx');
  await act(() => useIdeaboxStore.getState().resetForProject());
  history.replaceState(null, '', '/?' + new URLSearchParams({ view: 'ideabox', ideaWorkspace: project.id, question }));
  render(<IdeaboxView />);
  await waitFor(() => expect(document.querySelectorAll('[data-idea]')).toHaveLength(2), wait);
  press('Preview for planning', within(document.querySelector(`[data-idea="${project.ideas[0]}"]`)));
  expect(screen.getByLabelText('Why this').value).toBe('They need a heading');
  expect(screen.getByLabelText('What is still uncertain').value).toBe('Does it matter outside the warehouse?');
  expect(screen.getByLabelText('Option 1').value).toBe('Mail the open rows');
  expect(screen.getByLabelText('What it does not show').value).toBe('One planner only');
  type('How to check that it worked', 'A planner types nothing');
  save('Preview for planning');
  const link = await screen.findByRole('link', { name: 'Planning draft: Export the open rows' }, wait);

  openPlan(Object.fromEntries(new URLSearchParams(link.getAttribute('href').split('?')[1])));
  await pressed('Edit the draft');
  type('Why this', 'They need a heading and a date');
  type('What is still uncertain', 'Only one team was asked');
  type('How to check that it worked', 'Count the retyped rows');
  type('What it does not show', 'One planner, one week');
  type('Option 1', 'Mail them every morning');
  press('＋ Add an option');
  type('Option 2', 'Leave it');
  save('Edit the draft');
  await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit the draft' })).toBeNull(), wait);
  openPlan({ rm_tab: 'drafts' });
  fireEvent.click(await screen.findByRole('button', { name: /Export the open rows.*Awaiting placement/ }, wait));
  const shown = (await screen.findByRole('article', { name: 'Research draft' }, wait)).textContent;
  for (const text of ['They need a heading and a date', 'Only one team was asked', 'Count the retyped rows', 'One planner, one week', 'Mail them every morning', 'Leave it', 'Why do planners retype the file?']) expect(shown).toContain(text);
  expect(new URLSearchParams(location.search).get('rm_draft')).toBeTruthy();
  const strip = ([plan, list]) => [plan.map(({ id, status, depends_on }) => [id, status, depends_on]), list];
  expect(strip([await features(), await ideas()])).toEqual(strip(before));
});

it('chooses a target and a prerequisite, adds one item after a lost answer, and the item leads back', async () => {
  await page.get('/test/later');
  const id = await drafted();
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await form();
  expect(screen.getAllByRole('checkbox')).toHaveLength(3);
  fireEvent.click(screen.getByRole('checkbox', { name: /RD-6/ }));
  type('Required for', 'RD-5');
  expect(screen.getAllByRole('checkbox').map((box) => box.closest('label').textContent)).toEqual([expect.stringContaining('RD-4')]);
  fireEvent.click(screen.getByRole('checkbox', { name: /RD-4/ }));
  page.drop = true;
  save('Place in plan');
  await screen.findByRole('alert', {}, wait);
  // The item can exist despite the lost reply. Only a retry can reconcile it.
  expect(screen.queryByRole('button', { name: 'Cancel placement' })).toBeNull();
  await form();
  if (screen.queryByRole('form', { name: 'Place in plan' })) save('Place in plan');
  await screen.findByRole('button', { name: 'Open the work item' }, wait);
  const made = (await features()).filter((row) => row.promotedFrom);
  expect(made.map((row) => [row.title, row.depends_on])).toEqual([['Export with a heading', ['RD-4']]]);
  expect((await features()).find((row) => row.id === 'RD-5').depends_on).toEqual([made[0].id]);

  press('Open the work item');
  await waitFor(() => expect(document.querySelector('[data-feature-origin]')).toBeTruthy(), wait);
  const origin = document.querySelector('[data-feature-origin]');
  expect(origin.textContent).toContain('They need a heading');
  expect(origin.textContent).toContain('Nobody retypes it');
  expect(within(origin).getByRole('link', { name: 'Why do planners retype the file?' }).getAttribute('href')).toContain(encodeURIComponent(question));
  press('Return to the research draft', within(origin));
  await screen.findByText('In plan', { selector: 'h2' }, wait);
  expect(screen.queryByRole('button', { name: 'Edit the draft' })).toBeNull();
});

it('clearing local choices after a lost reply makes no claim about the earlier write', async () => {
  const id = await drafted();
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await form();
  type('Required for', 'RD-5');
  page.drop = true;
  save('Place in plan');
  await screen.findByRole('alert', {}, wait);
  const afterWrite = await features();
  const created = afterWrite.filter(row => row.promotedFrom === project.ideas[0]);
  expect(created).toHaveLength(1);
  expect(afterWrite.find(row => row.id === 'RD-5').depends_on).toContain(created[0].id);
  press('Edit the draft');
  press('Cancel', within(screen.getByRole('form', { name: 'Edit the draft' })));
  await form();
  press('Cancel placement');
  expect(screen.getByText('Your draft is still here.')).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Placement choices cleared' })).toBeTruthy();
  expect(screen.queryByText(/roadmap is unchanged|draft saved/i)).toBeNull();
  expect(await features()).toEqual(afterWrite);
});

it('is set aside and opened again without an item, then left unlinked on purpose', async () => {
  openPlan({ rm_tab: 'drafts', rm_draft: await drafted() });
  await form();
  press('Set aside');
  type('Reason', 'Not now');
  save('Set aside');
  await screen.findByText(/Reason: Not now/, {}, wait);
  expect(screen.queryByRole('form', { name: 'Place in plan' })).toBeNull();
  press('Open it again');
  type('Reason', 'Now');
  save('Open it again');
  await form();
  expect((await features()).filter((row) => row.promotedFrom)).toEqual([]);
  save('Place in plan');
  await screen.findByText('Left unlinked', {}, wait);
  expect((await features()).map((row) => row.depends_on)).toEqual([[], [], []]);
  expect((await drafts())[0].placed.target).toBeNull();
});

it('asks for a new reading when the idea changed, and shows no drafts on a phone', async () => {
  const id = await drafted();
  const changed = await page.patch('/api/ideabox/ideas/' + project.ideas[0], { title: 'Another idea now' });
  expect(changed.title).toBe('Another idea now');
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await screen.findByText(/The idea has changed since this draft was saved/, {}, wait);
  await form();
  expect(screen.getByRole('button', { name: 'Add to plan' }).disabled).toBe(true);
  press('Edit the draft');
  save('Edit the draft');
  await waitFor(() => expect(screen.queryByText(/The idea has changed/)).toBeNull(), wait);
  await form();
  expect(screen.getByRole('button', { name: 'Add to plan' }).disabled).toBe(false);
  setRemoteMode(true);
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await screen.findByRole('navigation', { name: 'Plan views' }, wait);
  expect(screen.queryByRole('button', { name: 'Research drafts' })).toBeNull();
  expect(screen.queryByRole('article', { name: 'Research draft' })).toBeNull();
});

it('opens an independent named proposal with this draft’s saved version and no placement', async () => {
  const id = await drafted({ outcome: 'Every planner can read the CSV', alternatives: ['Use a spreadsheet'] });
  const before = await drafts();
  const original = await features();
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await pressed('Start a proposal from this draft');
  await screen.findByRole('button', { name: 'Save proposal' }, wait);
  expect(screen.getByLabelText('Proposal name').value).toBe(words.title);
  expect(screen.getByLabelText('Brief').value).toBe('Every planner can read the CSV');
  expect(screen.getByLabelText('Alternative 1').value).toBe('Use a spreadsheet');
  const choose = screen.getByLabelText('Proposal target');
  const wanted = [...choose.options].find(row => row.value.endsWith('/RD-4'));
  expect(wanted).toBeTruthy();
  type('Proposal target', wanted.value);
  press('Add output');
  expect(screen.getByLabelText('Acceptance check 1').value).toBe(words.check);
  press('Remove output 1');
  press('Save proposal');
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit proposal' }).disabled).toBe(false), wait);
  const proposal = new URLSearchParams(location.search).get('rm_proposal');
  const { selected } = await page.get('/api/research/proposals/' + encodeURIComponent(proposal));
  expect(selected.fromDraft).toEqual({ id, mark: before[0].mark });
  expect(await drafts()).toEqual(before);
  expect(await features()).toEqual(original);
  press('Open original research draft');
  await form();
  expect(new URLSearchParams(location.search).get('rm_draft')).toBe(id);
  expect(new URLSearchParams(location.search).has('rm_proposal')).toBe(false);
});


it('cancels only the local placement choices, retaining the evidence and the draft revision', async () => {
  const id = await drafted({ alternatives: ['Try a date field instead'], uncertainty: 'Only one person asked' });
  const before = [await drafts(), await features(), await ideas()];
  openPlan({ rm_tab: 'drafts', rm_draft: id });
  await form();
  type('Required for', 'RD-5');
  fireEvent.click(screen.getByRole('checkbox', { name: /RD-4/ }));
  const list = screen.getByRole('list', { name: 'Placement preview' });
  expect(within(list).getAllByRole('listitem').map(item => item.textContent)).toEqual([
    expect.stringContaining('RD-4'), expect.stringContaining(words.title), expect.stringContaining('RD-5'),
  ]);
  press('Cancel placement');
  expect(screen.queryByRole('form', { name: 'Place in plan' })).toBeNull();
  expect(document.activeElement.textContent).toBe('Resume placement');
  expect(screen.getByText('Try a date field instead')).toBeTruthy();
  expect([await drafts(), await features(), await ideas()]).toEqual(before);
  press('Resume placement');
  const field = await form();
  expect(field.value).toBe('');
  expect(document.activeElement).toBe(field);
  expect(screen.getAllByRole('checkbox').every(input => !input.checked)).toBe(true);
});
