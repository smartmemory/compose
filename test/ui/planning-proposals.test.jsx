// Real roadmap and proposal routes. Discard a real reply after persistence to exercise recovery.
import React from 'react';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { getSensitiveToken, setSensitiveToken } from '../../src/lib/compose-api.js';
import { getWorkspaceId, setWorkspaceId } from '../../src/lib/wsFetch.js';
import { waveProject } from '../helpers/wave-project.js';
import RoadmapReader from '../../src/components/roadmap/reader/RoadmapReader.jsx';

// How long a case may take says nothing about the product. A test box is three times slower than the Mac these were written on.
const LIMIT = 60_000;
const WAIT = 15_000;
configure({ asyncUtilTimeout: WAIT });

const workspace = 'test-waves';
const by = name => screen.getByLabelText(name);
const button = name => screen.getByRole('button', { name });
const click = name => fireEvent.click(button(name));
const type = (name, value) => fireEvent.change(by(name), { target: { value } });
const wait = name => waitFor(() => {
  const found = button(name);
  expect(found.disabled).toBe(false);
  return found;
}, { timeout: WAIT });

async function open(t, lose = false, writable = false) {
  const sent = [];
  const files = waveProject({ enrolled: true });
  const prior = getWorkspaceId(), token = getSensitiveToken(), original = globalThis.fetch, url = location.href;
  const policy = JSON.stringify({ root: files.root, workspace, actor: 'reviewer',
    projects: writable ? { app: { records: 'docs/features' } } : {} });
  const server = spawn(process.execPath, ['test/helpers/proposal-server.js', files.root], {
    env: { ...process.env, COMPOSE_API_TOKEN: 'test-only', COMPOSE_ROADMAP_POLICY: policy }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const stopped = once(server, 'exit');
  t.onTestFinished(async () => {
    cleanup();
    server.stdin.end();
    globalThis.fetch = original;
    history.replaceState(null, '', url);
    setWorkspaceId(prior);
    setSensitiveToken(token);
    try { await stopped; } finally { files.close(); }
  });
  let origin;
  for await (const line of createInterface({ input: server.stdout }))
    if (line.startsWith('{')) { origin = JSON.parse(line).origin; break; }
  if (!origin) throw Error('Local server failed');
  globalThis.fetch = async (url, options) => {
    const address = new URL(url, origin);
    if (address.origin !== origin) throw Error('Only the local reader is available');
    if (options?.method === 'POST') sent.push([address.pathname, JSON.parse(options.body)]);
    const reply = await original(address.href, options);
    if (options?.method === 'POST') {
      if (lose === true || lose === address.pathname) {
        lose = false;
        await reply.text();
        throw Error('Reply lost');
      }
    }
    return reply;
  };
  setSensitiveToken('test-only');
  setWorkspaceId(workspace);
  history.replaceState(null, '', '/?rm=test-waves&rm_tab=work&rm_mode=waves&rm_selection=target&rm_target=app%3ASHIP-1&rm_simulation=4&rm_machineSlots=2');
  const reader = () => render(<RoadmapReader workspace={workspace} />);
  reader();
  fireEvent.click(await wait('Draft a proposal'));
  await wait('Save proposal');
  type('Proposal name', 'Weekly reports');
  type('Brief', 'Ship on Friday');
  return { sent, files, reader };
}

it('moves a simulation into an inert proposal, edits, compares, reloads and restores the original as a third revision', async t => {
  const { sent, reader } = await open(t);
  expect(by('Proposal target').value).toBe('test-waves/app/SHIP-1');
  expect(by('Workers').value).toBe('4');
  expect(by('Machine slots').value).toBe('2');
  for (const n of [1, 2]) {
    click('Add feature');
    type('Code ' + n, 'NEW-' + n);
    type('Title ' + n, 'Make ' + n);
  }
  type('Add prerequisite for NEW-2', 'test-waves/app/NEW-1');
  click('Add output');
  type('Output 1', 'Full report');
  type('Producer 1', 'test-waves/app/NEW-1');
  type('Consumer 1', 'test-waves/app/NEW-2');
  type('Acceptance check 1', 'Read 10 rows');
  expect(sent).toHaveLength(0);
  click('Save proposal');
  await wait('Edit proposal');
  const first = new URLSearchParams(location.search).get('rm_proposalRevision');
  expect(first).toMatch(/^[a-f0-9]{64}$/);
  expect(by('Proposed work').textContent).toContain('Needs test-waves/app/NEW-1');
  expect(by('Required outputs').textContent).toContain('Read 10 rows');
  click('Edit proposal');
  type('Proposal name', 'Monthly reports');
  type('Acceptance check 1', 'Read 30 rows');
  click('Save revision');
  await wait('Edit proposal');
  const diff = within(by('Revision comparison'));
  expect(diff.getByText('Read 30 rows')).toBeTruthy();
  expect(diff.getByText('Read 10 rows')).toBeTruthy();
  expect(new URLSearchParams(location.search).get('rm_against')).toBe(first);
  cleanup();
  reader();
  await wait('Edit proposal');
  type('Saved revision', first);
  await wait('Restore as new revision');
  expect(screen.queryByText('Edit proposal')).toBeNull();
  click('Restore as new revision');
  await wait('Edit proposal');
  expect(by('Saved revision').options).toHaveLength(3);
  expect(by('Saved revision').value).not.toBe(first);
  expect(sent[2][1].restoredFrom).toBe(first);
  expect(sent[2][1].content).toEqual(sent[0][1].content);
  expect(sent.map(([url]) => url)).toEqual(Array(3).fill('/api/research/proposals'));
  expect(screen.queryByText(/Review launch|Approve plan|Place in plan/)).toBeNull();
}, LIMIT);

it('recovers an interrupted reply with a read and preserves edits across a stale source refusal', async t => {
  const { sent, files } = await open(t, true);
  click('Save proposal');
  fireEvent.click(await wait('Check saved revision'));
  await wait('Edit proposal');
  expect(sent).toHaveLength(1);
  click('Edit proposal');
  type('Brief', 'Edited in place');
  files.change('BASE-1', { remainingMinutes: 92 });
  click('Save revision');
  await wait('Refresh source');
  expect(by('Brief').value).toBe('Edited in place');
  click('Refresh source');
  await screen.findByText(/Review the refreshed source/, {}, { timeout: WAIT });
  expect(by('Brief').value).toBe('Edited in place');
  click('Save revision');
  await wait('Edit proposal');
  expect(by('Saved revision').options).toHaveLength(2);
  expect(sent[1][1].source).not.toEqual(sent[2][1].source);
  expect(sent[2][1].content.brief).toEqual('Edited in place');
}, LIMIT);

it('reviews the exact brief evidence, keeps rejected wording and offers a changed statement again', async t => {
  const { sent, files } = await open(t);
  const before = files.state();
  type('Brief', 'API-1 needs FREE-1 for a second export. BASE-1 waits on API-1.');
  click('Save proposal');
  await wait('Review API-1 → FREE-1');
  expect(by('Suggested dependencies').textContent).toContain('for a second export');
  expect(by('Suggested dependencies').textContent).toContain('Inferred');
  expect(by('Suggested dependencies').textContent).toContain('Confidence');
  click('Review API-1 → FREE-1');
  type('Review reason', 'Already available');
  click('Reject suggestion');
  await wait('Edit proposal');
  expect(by('Suggested dependencies').textContent).toMatch(/Rejected.*Already available/);
  expect(by('Revision comparison').textContent).toContain('Rejected');
  click('Review BASE-1 → API-1');
  type('Review reason', 'Try a back edge');
  click('Use in proposal');
  await screen.findByText(/cycle/i, {}, { timeout: WAIT });
  expect(by('Saved revision').options).toHaveLength(2);
  type('Dependency type', 'soft');
  type('Review reason', 'Allow a later review');
  click('Use in proposal');
  await wait('Edit proposal');
  expect(by('Suggested dependencies').textContent).toMatch(/Advisory.*Allow a later review/);
  expect(by('Suggested dependencies').textContent).toContain('Rejected');
  click('Edit proposal');
  type('Brief', 'API-1 needs FREE-1 for a different report. BASE-1 waits on API-1.');
  click('Save revision');
  await wait('Review API-1 → FREE-1');
  expect(by('Suggested dependencies').textContent).toContain('Needs review');
  expect(by('Suggested dependencies').textContent).not.toContain('Already available');
  expect(by('Suggested dependencies').textContent).toContain('Allow a later review');
  expect(sent).toHaveLength(5);
  expect(sent.every(([url]) => url === '/api/research/proposals')).toBe(true);
  expect(files.state().filter(([path]) => !path.endsWith('/records.json'))).toEqual(before);
}, LIMIT);

it('forecasts two dated drafts with a required handoff and keeps a saved comparison through reload without further writes', async t => {
  const { sent, files, reader } = await open(t);
  click('Add feature');
  type('Code 1', 'EXPORT-1');
  type('Title 1', 'Prepare export');
  type('Remaining minutes 1', '15');
  click('Add output');
  type('Output 1', 'Reports CSV');
  type('Producer 1', 'test-waves/app/SHIP-1');
  type('Consumer 1', 'test-waves/app/EXPORT-1');
  type('Acceptance check 1', 'Check the total');
  type('Proposal target', 'test-waves/app/EXPORT-1');
  click('Save proposal');
  await wait('Edit proposal');
  click('Edit proposal');
  type('Machine slots', '1');
  click('Save revision');
  await wait('Simulate saved waves');
  const before = files.state();
  click('Simulate saved waves');
  await screen.findByLabelText('Reference revision');
  expect(by('Reference revision').textContent).toContain('55 min');
  expect(by('Selected revision').textContent).toContain('75 min');
  expect(by('Saved proposal forecast').textContent).toContain('20 min longer');
  expect(by('Proposed placements').textContent).toContain('EXPORT-1');
  expect(by('Proposed placements').textContent).toContain('Reports CSV');
  expect(new URLSearchParams(location.search).get('rm_forecast')).toBe('waves');
  expect(files.state()).toEqual(before);
  cleanup();
  files.change('BASE-1', { remainingMinutes: 210 });
  reader();
  await screen.findByLabelText('Reference revision');
  expect(by('Selected revision').textContent).toContain('75 min');
  expect(screen.queryByText(/Review launch|Start build|Save revision|Approve plan/)).toBeNull();
  click('Return to proposal');
  await wait('Edit proposal');
  expect(by('Revision comparison')).toBeTruthy();
  expect(sent).toHaveLength(2);
}, LIMIT);

it('explains pending links and separates the longest work by time from the most steps', async t => {
  const { sent } = await open(t);
  type('Brief', 'API-1 needs FREE-1.');
  click('Save proposal');
  await wait('Simulate saved waves');
  click('Simulate saved waves');
  const forecast = await screen.findByLabelText('Saved proposal forecast');
  expect(forecast.textContent).toMatch(/1 unreviewed suggestion excluded/);
  expect(forecast.textContent).toContain('Longest path by time');
  expect(forecast.querySelector('.ex-row article').textContent).toContain('Longest by time');
  expect(forecast.querySelector('.ex-row article').textContent).toContain('Most steps');
  expect(sent).toHaveLength(1);
}, LIMIT);

it('rejects a different workspace in list and save replies and a different proposal in the forecast', async t => {
  const { ProposalDesk } = await import('../../src/components/roadmap/reader/ProposalDesk.jsx');
  const { ProposalForecast } = await import('../../src/components/roadmap/reader/ProposalForecast.jsx');
  const { save, latestProposal } = await import('../../src/components/roadmap/reader/proposalApi.js');
  const { sent, files } = await open(t);
  click('Save proposal');
  await wait('Edit proposal');
  const command = sent[0][1];
  const id = 'discussion:' + command.request;
  const headers = { 'X-Compose-Workspace-Id': workspace };
  const record = await (await fetch('/api/research/proposals/' + encodeURIComponent(id), { headers })).json();
  expect(record.id).toBe(id);
  const before = files.state();
  // Model a response in flight when the active workspace changes. Use the
  // actual response of the original project, without changing any of its data.
  cleanup();
  const deliver = globalThis.fetch;
  expect((await latestProposal(workspace, id, record.current)).current).toBe(record.current);
  const other = 'discussion:' + crypto.randomUUID();
  globalThis.fetch = (url, options) => deliver(String(url).replace(encodeURIComponent(other), encodeURIComponent(id)), options);
  await expect(latestProposal(workspace, other, record.current)).rejects.toThrow(/latest proposal could not be verified/);
  setWorkspaceId('other');
  globalThis.fetch = (url, options) => deliver(url, {
    ...options, headers: { ...options.headers, ...headers },
  });
  await expect(latestProposal('other', id, record.current)).rejects.toThrow(/latest proposal could not be verified/);
  await expect(save('other', command)).rejects.toThrow(/save was not confirmed/);
  render(<ProposalDesk workspace="other" route={{ proposal: 'list' }} />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/Weekly reports/)).toBeNull();
  cleanup();
  render(<ProposalForecast workspace={workspace} route={{ proposal: 'discussion:' + crypto.randomUUID() }} record={record} />);
  expect(screen.getByRole('alert').textContent).toContain('could not be verified');
  expect(screen.queryByLabelText('Selected revision')).toBeNull();
  expect(files.state()).toEqual(before);
}, LIMIT);

it('keeps an unreadable list distinct from an empty list and retries the same workspace', async t => {
  const { files, sent } = await open(t);
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  click('Save proposal');
  await wait('Edit proposal');
  const store = join(files.root, '.compose/data/records.json');
  const original = readFileSync(store);
  try {
    writeFileSync(store, '{');
    click('All proposals');
    await screen.findByRole('alert');
    expect(screen.queryByText(/No proposals yet/)).toBeNull();
  } finally { writeFileSync(store, original); }
  click('Read it again');
  await screen.findByText(/Weekly reports · test-waves/);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(sent).toHaveLength(1);
}, LIMIT);

for (const entry of ['pinned', 'latest']) {
  it('keeps only my edits across three conflict reviews and a reload on a ' + entry + ' link', async t => {
    const { save } = await import('../../src/components/roadmap/reader/proposalApi.js');
    const { sent, reader } = await open(t);
    click('Save proposal');
    await wait('Edit proposal');
    const command = sent[0][1];
    const id = 'discussion:' + command.request;
    let of = new URLSearchParams(location.search).get('rm_proposalRevision');
    const other = async (name, workers) => {
      const reply = await save(workspace, { request: crypto.randomUUID(), id, of, source: command.source,
        content: { ...command.content, name, workers } });
      of = reply.proposalRevision;
    };
    const reload = () => { cleanup(); reader(); };
    if (entry === 'latest') {
      const url = new URL(location.href);
      url.searchParams.delete('rm_proposalRevision');
      history.replaceState(null, '', url);
      reload();
    }
    fireEvent.click(await wait('Edit proposal'));
    type('Brief', 'My report deadline');
    await act(async () => { await other('Two', 5); });
    if (entry === 'latest') reload();
    else click('Save revision');
    fireEvent.click(await wait('Compare with latest'));
    await screen.findByLabelText('Concurrent changes');
    expect(by('Proposal name').value).toBe('Two');
    expect(by('Workers').value).toBe('5');
    expect(by('Brief').value).toBe('My report deadline');
    reload();
    await wait('Compare with latest');
    await screen.findByLabelText('Brief', {}, { timeout: WAIT });
    expect(button('Save revision').disabled).toBe(true);
    const posts = sent.length;
    fireEvent.submit(by('Proposal editor'));
    expect(sent).toHaveLength(posts);
    expect(button('Save revision').disabled).toBe(true);
    await act(async () => { await other('Three', 7); });
    click('Compare with latest');
    await screen.findByLabelText('Concurrent changes');
    expect(by('Proposal name').value).toBe('Three');
    expect(by('Workers').value).toBe('7');
    expect(by('Brief').value).toBe('My report deadline');
    expect(button('Save revision').disabled).toBe(true);
    fireEvent.click(by('I reviewed the latest revision'));
    await act(async () => { await other('Four', 9); });
    click('Save revision');
    await wait('Compare with latest');
    expect(by('I reviewed the latest revision').checked).toBe(false);
    expect(button('Save revision').disabled).toBe(true);
    click('Compare with latest');
    await waitFor(() => expect(by('Proposal name').value).toBe('Four'), { timeout: WAIT });
    expect(by('Workers').value).toBe('9');
    expect(by('Brief').value).toBe('My report deadline');
    expect(by('I reviewed the latest revision').checked).toBe(false);
    fireEvent.click(by('I reviewed the latest revision'));
    click('Save revision');
    await wait('Edit proposal');
    expect(by('Saved revision').options).toHaveLength(5);
    expect(sent.at(-1)[1]).toMatchObject({ id, of, content: { name: 'Four', workers: 9, brief: 'My report deadline' } });
  }, LIMIT);
}

it('makes an earlier draft reachable after another editor sets the proposal aside and it is reopened', async t => {
  const { save } = await import('../../src/components/roadmap/reader/proposalApi.js');
  const { sent } = await open(t);
  click('Save proposal');
  await wait('Edit proposal');
  const id = 'discussion:' + sent[0][1].request;
  const of = new URLSearchParams(location.search).get('rm_proposalRevision');
  click('Edit proposal');
  type('Brief', 'Keep me when the proposal returns');
  await act(async () => { await save(workspace, { id, request: crypto.randomUUID(), of, action: 'set-aside' }); });
  click('Save revision');
  await wait('Compare with latest');
  const posts = sent.length;
  click('Compare with latest');
  await screen.findByText('This proposal was set aside. Your edits are still here. Reopen it from All proposals.', {}, { timeout: WAIT });
  expect(by('Brief').value).toBe('Keep me when the proposal returns');
  expect(sent).toHaveLength(posts);
  click('All proposals');
  fireEvent.click(await screen.findByText('Set aside (1)'));
  fireEvent.click(await wait(/Weekly reports ·/));
  fireEvent.click(await wait('Reopen proposal'));
  fireEvent.click(await wait('Resume unsaved edits'));
  await wait('Compare with latest');
  await screen.findByLabelText('Brief', {}, { timeout: WAIT });
  expect(by('Brief').value).toBe('Keep me when the proposal returns');
  expect(button('Save revision').disabled).toBe(true);
  click('Compare with latest');
  await screen.findByLabelText('Concurrent changes');
  fireEvent.click(by('I reviewed the latest revision'));
  click('Save revision');
  await wait('Edit proposal');
  expect(by('Saved revision').options).toHaveLength(4);
  expect(sent.at(-1)[1].content.brief).toBe('Keep me when the proposal returns');
  expect(screen.queryByText('Resume unsaved edits')).toBeNull();
}, LIMIT);

async function savedFiling(t, { lose = false, writable = true } = {}) {
  const opened = await open(t, lose && '/api/roadmap/apply', writable);
  const { files, sent } = opened;
  click('Add feature');
  type('Code 1', 'TOTAL-1');
  type('Title 1', 'Count totals');
  type('Remaining minutes 1', '0');
  type('Add prerequisite for TOTAL-1', 'test-waves/app/BASE-1');
  click('Add output');
  type('Output 1', 'Weekly totals');
  type('Producer 1', 'test-waves/app/TOTAL-1');
  type('Consumer 1', 'test-waves/app/SHIP-1');
  type('Acceptance check 1', 'Include all seven days');
  click('Save proposal');
  await wait('Edit proposal');
  const file = join(files.root, 'docs/features/TOTAL-1/feature.json');
  const history = join(files.root, '.compose/roadmap-changes');
  return { ...opened, file, events: () => existsSync(history) ? readdirSync(history).filter(name => name.endsWith('.json')) : [],
    applies: () => sent.filter(([path]) => path === '/api/roadmap/apply') };
}

it('previews a saved proposal, cancels, explicitly files once and returns to a receipt with History', async t => {
  const { sent, reader, file, events, applies } = await savedFiling(t);
  expect(events()).toEqual([]);
  expect(existsSync(file)).toBe(false);
  click('Review changes for app');
  const confirm = 'File 2 changes in app';
  await wait(confirm);
  const preview = by('Changes in app');
  expect(preview.textContent).toContain('Count totals');
  expect(preview.textContent).toContain('0 min');
  expect(preview.textContent).toContain('Include all seven days');
  expect(preview.textContent).toContain('app/BASE-1');
  expect(preview.textContent).toContain('app/TOTAL-1');
  click('Cancel filing');
  expect(applies()).toHaveLength(0);
  expect(events()).toEqual([]);
  click('Review changes for app');
  fireEvent.click(await wait(confirm));
  await wait('History for app/TOTAL-1');
  expect(by('File in backlog').textContent).toContain('1 of 1 project filed');
  expect(screen.queryByRole('button', { name: 'Review changes for app' })).toBeNull();
  expect(events()).toHaveLength(1);
  expect(applies()).toHaveLength(1);
  const { digest, ...command } = applies()[0][1];
  expect(command).toEqual(sent.filter(([path]) => path === '/api/roadmap/preview').at(-1)[1]);
  expect(digest).toMatch(/^[a-f0-9]{64}$/);
  expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ commitment: 'backlog', status: 'PLANNED' });
  cleanup();
  reader();
  fireEvent.click(await wait('History for app/TOTAL-1'));
  const params = new URLSearchParams(location.search);
  expect(params.get('rm_event')).toEqual('change-1-app:TOTAL-1');
  expect(params.get('rm_proposal')).toBeNull();
  expect(applies()).toHaveLength(1);
  expect(sent.map(([path]) => path)).not.toContain('/api/build/start');
}, LIMIT);

it('checks receipts after a lost filing reply without another approval or second write', async t => {
  const { applies, events } = await savedFiling(t, { lose: true });
  click('Review changes for app');
  fireEvent.click(await wait('File 2 changes in app'));
  fireEvent.click(await wait('Check filing receipts'));
  await wait('History for app/SHIP-1');
  expect(applies()).toHaveLength(1);
  expect(events()).toHaveLength(1);
}, LIMIT);

it('refuses a changed roadmap after preview, preserves the draft and starts nothing', async t => {
  const { files, applies, events, file } = await savedFiling(t);
  click('Review changes for app');
  await wait('File 2 changes in app');
  files.change('BASE-1', { remainingMinutes: 91 });
  click('File 2 changes in app');
  await waitFor(() => expect(by('File in backlog').textContent).toMatch(/roadmap changed/i), { timeout: WAIT });
  expect(events()).toEqual([]);
  expect(applies()).toHaveLength(1);
  expect(existsSync(file)).toBe(false);
  expect(screen.queryByRole('button', { name: 'Retry same filing' })).toBeNull();
  await wait('Edit proposal');
}, LIMIT);

it('explains read-only access without offering to file, while keeping the draft and simulation available', async t => {
  const { events, sent } = await savedFiling(t, { writable: false });
  expect(by('File in backlog').textContent).toContain('Write access required');
  expect(screen.queryByRole('button', { name: 'Review changes for app' })).toBeNull();
  expect(button('Simulate saved waves').disabled).toBe(false);
  expect(events()).toEqual([]);
  expect(sent.map(([path]) => path)).toEqual(['/api/research/proposals']);
}, LIMIT);
