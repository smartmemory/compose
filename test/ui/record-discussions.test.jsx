/**
 * COMP-ROOM-IDEAS, row B-DI: a person asks about an idea or an item, writes a proposal with alternatives, sees whether a
 * message arrived, and ends the discussion with a reason. The real route; only the origin of the requests is stubbed.
 */
import React from 'react';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ItemDetailPanel from '../../src/components/vision/ItemDetailPanel.jsx';
import RecordDiscussions from '../../src/components/shared/RecordDiscussions.jsx';
import { setSensitiveToken } from '../../src/lib/compose-api.js';
import { setWorkspaceId } from '../../src/lib/wsFetch.js';
import { setRemoteMode } from '../../src/lib/wsUrl.js';

let workspace = null;
vi.mock('../../src/contexts/WorkspaceContext.jsx', () => ({ useWorkspace: () => ({ workspace: { id: workspace } }) }));
const TOKEN = 'test-token-of-the-page';
const original = globalThis.fetch;
const wait = { timeout: 15000 };
let project, child, drop;

beforeEach(async () => {
  child = spawn(process.execPath, ['test/helpers/discussion-server.js'], { env: { ...process.env, COMPOSE_API_TOKEN: TOKEN }, stdio: ['pipe', 'pipe', 'inherit'] });
  for await (const line of createInterface({ input: child.stdout })) if (line.startsWith('{')) { project = JSON.parse(line); break; }
  drop = false;
  globalThis.fetch = async (url, options) => {
    const response = await original(new URL(url, project.origin).href, options);
    if (drop && options?.method === 'POST') { drop = false; throw new TypeError('connection lost'); }
    return response;
  };
  workspace = project.id;
  setWorkspaceId(project.id);
  setSensitiveToken(TOKEN);
});
afterEach(async () => { cleanup(); setRemoteMode(false); globalThis.fetch = original; setWorkspaceId(null); setSensitiveToken(null); history.replaceState(null, '', '/'); child.stdin.end(); await once(child, 'exit'); });

const type = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
const pressed = async (name) => fireEvent.click(await screen.findByRole('button', { name }, wait));
const shown = (text) => screen.findByText(text, {}, wait);
const get = async (path) => (await original(project.origin + path, { headers: { 'X-Compose-Workspace-Id': project.id } })).json();
const stored = async (subject = project.idea) => (await get('/api/discussions?' + new URLSearchParams(subject))).discussions;
const ask = async (to = '') => {
  await pressed('Start a discussion');
  type('Question', 'Should it be one file?');
  type(/Who it is for/, to);
  type(/Your name/, 'Mira');
  press('Save question');
  await waitFor(() => expect(document.querySelectorAll('[data-discussion]')).toHaveLength(1), wait);
};
const propose = async () => {
  await pressed('Propose a change');
  type('What should change', 'One file for each day');
  type(/Alternative 1/, 'One file');
  press('Add an alternative');
  type(/Alternative 2/, 'No file');
  press('Save proposal');
  await waitFor(() => expect(document.querySelector('[data-entry="proposal"]')).toBeTruthy(), wait);
};

it('asks, proposes with alternatives and accepts one with a reason, and says that nothing changed by it', async () => {
  for (const subject of [project.idea, project.item]) {
    render(<RecordDiscussions {...subject} />);
    await shown('Nobody has asked a question or proposed a change here.');
    await ask();
    const box = document.querySelector('[data-discussion]');
    expect(box.textContent).toMatch(/Mira \(name not verified\) · .*2026/);
    expect(box.textContent).toContain('About version ' + project.commit.slice(0, 7));
    await propose();
    expect(box.textContent).toMatch(/Proposed changeOne file for each day.*Alternative 1One file.*Alternative 2No file/);
    press('Accept: Alternative 1');
    expect(screen.queryByRole('form', { name: 'Accept: Alternative 1' })).toBeTruthy();
    type('Reason', 'Easier to send');
    fireEvent.submit(screen.getByRole('form', { name: 'Accept: Alternative 1' }));
    await shown('Reason: Easier to send');
    expect(box.open).toBe(true);
    expect(box.textContent).toContain('Alternative 1 · Accepted');
    expect(box.textContent).toContain('Accepting changed nothing yet.');
    expect(screen.queryByRole('button', { name: 'Reply' })).toBeNull();
    const link = new URL(screen.getByRole('link', { name: 'Link to this discussion' }).href).searchParams;
    expect([link.get(subject.kind), link.has('discussion')]).toEqual([subject.id, true]);
    press('The change is made');
    await shown(/Nothing has changed/);
    cleanup();
  }
  expect((await get('/test/gate')).status).toBe('pending');
});

it('notes the change after it was made the ordinary way', async () => {
  const { rerender } = render(<RecordDiscussions {...project.idea} revision="1" />);
  await ask();
  await propose();
  press('Accept: Proposed change');
  type('Reason', 'Yes');
  fireEvent.submit(screen.getByRole('form', { name: 'Accept: Proposed change' }));
  await shown('Reason: Yes');
  await get('/test/edit');
  rerender(<RecordDiscussions {...project.idea} revision="2" />);
  await shown(/Since then: this has been edited/);
  press('The change is made');
  await shown(/^Applied, noted by/);
});

it('says whether a message arrived only when somebody noted it', async () => {
  render(<RecordDiscussions {...project.idea} />);
  await ask('Tomas');
  await shown('For Tomas · Not known whether it arrived');
  press('Reply');
  type('Message', 'One is easier');
  press('Save message');
  await shown('Saved here. Nobody is named as the one it is for.');
  expect(screen.getByText('For Tomas · Not known whether it arrived')).toBeTruthy();
  press('It arrived');
  await shown(/^For Tomas · Arrived, noted by/);
});

it('keeps what was typed after a lost answer and stores it once', async () => {
  render(<RecordDiscussions {...project.idea} />);
  await pressed('Start a discussion');
  type('Question', 'Why?');
  drop = true;
  press('Save question');
  await shown(/not known whether this was saved/);
  expect(screen.getByLabelText('Question').value).toBe('Why?');
  press('Save question');
  await waitFor(() => expect(document.querySelectorAll('[data-discussion]')).toHaveLength(1), wait);
  expect(await stored()).toHaveLength(1);
});

it('offers no proposal once the idea was edited, and still ends the discussion', async () => {
  const { rerender } = render(<RecordDiscussions {...project.idea} revision="1" />);
  await ask();
  await get('/test/edit');
  rerender(<RecordDiscussions {...project.idea} revision="2" />);
  await shown(/start a new discussion/);
  expect(screen.queryByRole('button', { name: 'Propose a change' })).toBeNull();
  press('Set aside');
  type('Reason', 'Changed meanwhile');
  fireEvent.submit(screen.getByRole('form', { name: 'Set aside' }));
  await shown('Reason: Changed meanwhile');
});

it('opens the discussion an address names, and shows unknown for what an old one lacks', async () => {
  const record = await get('/test/old');
  history.replaceState(null, '', '/?discussion=' + encodeURIComponent(record.id));
  render(<RecordDiscussions {...project.idea} />);
  await shown('About version unknown');
  expect(document.querySelector('[data-discussion]').open).toBe(true);
  const link = new URL(within(document.body).getByRole('link', { name: 'Link to this discussion' }).href);
  expect(link.searchParams.get('discussion')).toBe(record.id);
  expect(link.searchParams.get('idea')).toBe(project.idea.id);
});

it('stands on the detail of an item, not on one of another project', async () => {
  vi.stubGlobal('WebSocket', class { close() {} });
  const noop = () => {};
  const props = { item: project.record, items: [], connections: [], gates: [], onUpdate: noop, onDelete: noop, onCreateConnection: noop,
    onDeleteConnection: noop, onSelect: noop, onClose: noop, onPressureTest: noop, onResolveGate: noop };
  const { unmount } = render(<ItemDetailPanel {...props} />);
  await ask();
  expect(await stored(project.item)).toHaveLength(1);
  unmount();
  render(<ItemDetailPanel {...props} readOnly />);
  expect(screen.queryByRole('region', { name: 'Questions and proposals' })).toBeNull();
  vi.unstubAllGlobals();
});

it('shows nothing to a remote client', () => {
  setRemoteMode(true);
  const { container } = render(<RecordDiscussions {...project.idea} />);
  expect(container.innerHTML).toBe('');
});
