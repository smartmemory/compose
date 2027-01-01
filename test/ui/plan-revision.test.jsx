// The Planning panel over the real reader and plan routes. Only the approver policy and the disposable files are varied.
import React from 'react';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getSensitiveToken, setSensitiveToken } from '../../src/lib/compose-api.js';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import RoadmapReader from '../../src/components/roadmap/reader/RoadmapReader.jsx';

const LIMIT = 90_000;
const WAIT = 20_000;
configure({ asyncUtilTimeout: WAIT });
const workspace = 'test-filing';

const button = name => screen.getByRole('button', { name });
const wait = name => waitFor(() => {
  const found = button(name);
  expect(found.disabled).toBe(false);
  return found;
}, { timeout: WAIT });
const type = value => fireEvent.change(screen.getByLabelText('Reason for this review'), { target: { value } });
const waves = '/?rm=test-filing&rm_tab=work&rm_mode=waves&rm_selection=target&rm_target=app%3ASHOW-1&rm_simulation=2';

async function open(t, { approvers = ['app', 'data'], mode = '' } = {}) {
  const sent = [], lose = [];
  const prior = getWorkspaceId(), token = getSensitiveToken(), original = globalThis.fetch, url = location.href;
  const server = spawn(process.execPath, ['test/helpers/plan-revision-server.js', mode], {
    env: { ...process.env, COMPOSE_API_TOKEN: 'test-only', APPROVERS: approvers.join(',') }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const stopped = once(server, 'exit');
  t.onTestFinished(async () => {
    cleanup();
    server.stdin.end();
    globalThis.fetch = original;
    history.replaceState(null, '', url);
    sessionStorage.clear();
    setWorkspaceId(prior);
    setSensitiveToken(token);
    await stopped;
  });
  let ready;
  for await (const line of createInterface({ input: server.stdout }))
    if (line.startsWith('{')) { ready = JSON.parse(line); break; }
  if (!ready) throw Error('Local server failed');
  globalThis.fetch = async (target, options) => {
    const address = new URL(target, ready.origin);
    if (address.origin !== ready.origin) throw Error('Only the local reader is available');
    const post = options?.method === 'POST';
    if (post) sent.push([address.pathname, JSON.parse(options.body)]);
    const reply = await original(address.href, options);
    if (post && lose[0] === address.pathname) {
      lose.shift();
      await reply.text();
      throw Error('Reply lost');
    }
    return reply;
  };
  setSensitiveToken('test-only');
  setWorkspaceId(workspace);
  const link = ready.proposal ? '/?' + new URLSearchParams({ rm: workspace, rm_tab: 'drafts',
    rm_proposal: ready.proposal.id, rm_proposalRevision: ready.proposal.revision }) : waves;
  history.replaceState(null, '', link);
  const reader = () => render(<RoadmapReader workspace={workspace} />);
  reader();
  const applies = () => sent.filter(([path]) => path === '/api/roadmap/apply').map(([, body]) => body);
  const feature = (project, code) => join(ready.root, project, 'docs/features', code, 'feature.json');
  const change = (project, code, updates) => writeFileSync(feature(project, code),
    JSON.stringify({ ...JSON.parse(readFileSync(feature(project, code), 'utf8')), ...updates }));
  return { ...ready, sent, lose, applies, change, reader };
}

const panel = owner => screen.getByRole('region', { name: 'Comparison for ' + owner });
async function compare(owner, reason = 'Check the next handoff') {
  fireEvent.click(await wait('Plan for ' + owner));
  type(reason);
  fireEvent.click(await wait('Compare the plan for ' + owner));
  await waitFor(() => panel(owner));
}

it('compares one project with qualified names, and a changed reason or plan voids the comparison', async t => {
  const page = await open(t);
  fireEvent.click(await wait('Plan for app'));
  expect(button('Compare the plan for app').disabled).toBe(true);
  expect(screen.getByLabelText('Reason for this review').value).toBe('');
  fireEvent.click(button('Plan for app'));
  await compare('app');
  const view = within(panel('app'));
  expect(view.getByText('test-filing/app/SHOW-1')).toBeTruthy();
  expect(view.getByText('app · Proposed first revision')).toBeTruthy();
  expect(view.queryByText(/First approved revision/)).toBeNull();
  expect(screen.queryByRole('region', { name: 'Approval receipt for app' })).toBeNull();
  expect(page.applies()).toHaveLength(0);
  expect(view.getByText('test-filing/app/BASE-1')).toBeTruthy();
  const [path, command] = page.sent.at(-1);
  expect(path).toBe('/api/roadmap/preview');
  expect(command.request).toMatch(/^[a-f0-9-]{36}$/);
  expect(command).toMatchObject({ project: 'app', code: 'SHOW-1', values: { targetProject: 'app' }, reason: 'Check the next handoff' });
  type('Another reason');
  expect(screen.queryByRole('region', { name: 'Comparison for app' })).toBeNull();
  expect(screen.getByText(/Compare again before approving/)).toBeTruthy();
  fireEvent.click(button('Compare the plan for app'));
  await waitFor(() => panel('app'));
  page.change('app', 'BASE-1', { description: 'A different input' });
  window.dispatchEvent(new Event('focus'));
  await screen.findByRole('alert');
  expect(screen.getByRole('alert').textContent).toContain('The plan changed');
  expect(screen.queryByRole('region', { name: 'Comparison for app' })).toBeNull();
  expect(page.applies()).toEqual([]);
}, LIMIT);

it('explains a read-only project before anything can be approved', async t => {
  const page = await open(t, { approvers: ['app'], mode: 'filed' });
  await compare('data', 'Filed the new reader');
  expect(screen.getByText(/You can compare the plan for data, but this computer is not permitted to approve it/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Approve/ })).toBeNull();
  expect(page.sent.at(-1)[1].values).toEqual({ targetProject: 'app', proposal: page.proposal.id, proposalRevision: page.proposal.revision });
  expect(within(panel('data')).getByText(/app: reviewed and approved separately/)).toBeTruthy();
}, LIMIT);

const approve = owner => fireEvent.click(button('Approve the plan for ' + owner));
const receipt = owner => screen.findByRole('region', { name: 'Approval receipt for ' + owner });
const shows = async (owner, text) => waitFor(() => expect(screen.getByRole('region', { name: 'Approval receipt for ' + owner }).textContent).toContain(text), { timeout: 10000 });

it('records one approval on the press, and shows the receipt under the reviewer the server names', async t => {
  const page = await open(t);
  await compare('app', 'Keep the completed base');
  expect(page.applies()).toEqual([]);
  const [, command] = page.sent.at(-1);
  const press = button('Approve the plan for app');
  fireEvent.click(press);
  fireEvent.click(press);
  const saved = await receipt('app');
  expect(saved.textContent).toContain('reviewer');
  expect(saved.textContent).toContain('Keep the completed base');
  expect(page.applies()).toHaveLength(1);
  expect(page.applies()[0]).toMatchObject({ request: command.request, reason: command.reason });
  expect(screen.queryByRole('region', { name: 'Comparison for app' })).toBeNull();
}, LIMIT);

it('keeps a lost reply unconfirmed through a reload and repeats the same request', async t => {
  const page = await open(t);
  await compare('app');
  page.lose.push('/api/roadmap/apply');
  approve('app');
  await screen.findByText(/Approval unconfirmed/);
  expect(screen.getByText(/Approval for app is not confirmed/)).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Approval receipt for app' })).toBeNull();
  cleanup();
  page.reader();
  const retry = await wait('Retry the same approval');
  expect(screen.queryByRole('region', { name: 'Approval receipt for app' })).toBeNull();
  expect(screen.queryByRole('group', { name: 'Approved versions' })).toBeNull();
  fireEvent.click(retry);
  expect((await receipt('app')).textContent).toContain('Version 1 approved');
  const [first, second] = page.applies();
  expect(second).toEqual(first);
  expect(page.applies()).toHaveLength(2);
}, LIMIT);

it('confirms a lost reply from saved history without a second write', async t => {
  const page = await open(t);
  await compare('app');
  page.lose.push('/api/roadmap/apply');
  approve('app');
  fireEvent.click(await wait('Check the saved history'));
  await receipt('app');
  expect(page.applies()).toHaveLength(1);
  expect(screen.queryByText(/is not confirmed/)).toBeNull();
}, LIMIT);

it('refuses a plan that changed after the comparison, and keeps nothing pending', async t => {
  const page = await open(t);
  await compare('app');
  page.change('app', 'BASE-1', { description: 'Changed after the comparison' });
  approve('app');
  await screen.findByText(/Not approved\. /);
  expect(screen.queryByRole('region', { name: 'Approval receipt for app' })).toBeNull();
  expect(screen.queryByText(/is not confirmed/)).toBeNull();
}, LIMIT);

it('lists approved versions and reopens the linked receipt after a reload', async t => {
  const page = await open(t);
  await compare('app', 'First plan');
  approve('app');
  await shows('app', 'Version 1 approved');
  page.change('app', 'BASE-1', { description: 'A second reading' });
  type('Second plan');
  fireEvent.click(await wait('Compare the plan for app'));
  await waitFor(() => panel('app'));
  approve('app');
  await shows('app', 'Version 2 approved');
  fireEvent.click(await wait('Version 1'));
  await shows('app', 'Reason · First plan');
  const link = screen.getByRole('link', { name: 'Link to version 1' }).href;
  expect(link).toContain('rm_planVersion=1');
  expect(window.location.href).toBe(link);
  cleanup();
  page.reader();
  await shows('app', 'Reason · First plan');
  expect(screen.getByRole('button', { name: 'Version 1' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button', { name: 'Version 2' }).getAttribute('aria-pressed')).toBe('false');
  expect(page.applies()).toHaveLength(2);
}, LIMIT);

it('says when a linked version does not exist', async t => {
  await open(t);
  await compare('app');
  await screen.findByText('No approved version yet.');
  const url = new URL(window.location.href);
  url.searchParams.set('rm_planVersion', '9');
  window.history.replaceState(window.history.state, '', url);
  fireEvent.popState(window);
  await screen.findByText("Version 9 is not in this plan's history.");
}, LIMIT);

it('stays unconfirmed when a retry is refused, until the person stops checking', async t => {
  const page = await open(t);
  await compare('app');
  const real = globalThis.fetch;
  globalThis.fetch = (input, options) => String(input.url ?? input).includes('/api/roadmap/apply')
    ? Promise.reject(Error('offline')) : real(input, options);
  approve('app');
  await screen.findByText(/Approval unconfirmed/);
  globalThis.fetch = real;
  page.change('app', 'BASE-1', { description: 'Changed while unanswered' });
  fireEvent.click(await wait('Retry the same approval'));
  await screen.findByText(/Approval unconfirmed\. .*changed/);
  expect(screen.getByText(/Approval for app is not confirmed/)).toBeTruthy();
  fireEvent.click(await wait('Check the saved history'));
  await screen.findByText('No saved approval found yet.');
  fireEvent.click(await wait('Stop checking this request'));
  await screen.findByText(/Stopped checking/);
  expect(screen.queryByText(/is not confirmed/)).toBeNull();
  await screen.findByText('No approved version yet.');
}, LIMIT);
