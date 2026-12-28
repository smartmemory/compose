/** COMP-V2-GAPS-WAVE-2 (B-DS2): the page says who wrote each design message and which version of the design it was about. */
import React from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../src/lib/wsFetch.js', async (orig) => ({ ...(await orig()), wsFetch: vi.fn() }));
vi.mock('@/components/ui/DialogProvider.jsx', () => ({ usePrompt: () => vi.fn() }));

import { wsFetch } from '../../src/lib/wsFetch.js';
import { useDesignStore } from '../../src/components/vision/useDesignStore.js';
import DesignView from '../../src/components/vision/DesignView.jsx';

const work = { commit: 'abcdef0123456789abcdef0123456789abcdef01', uncommitted: false, plan: null };
const marks = (kind, name, design) => ({ author: { kind, name }, item: 'RD-4', about: { design, work } });
const old = { role: 'human', type: 'text', content: 'From before' };
const asked = { role: 'human', type: 'text', content: 'We rate papers', ...marks('person', 'dana', 1) };
const answered = { role: 'assistant', type: 'text', content: 'Which scale?', ...marks('agent', 'claude', 1) };
const session = (extra) => ({ id: 'd1', scope: 'feature', featureCode: 'RD-4', status: 'active', messages: [old, asked, answered], decisions: [], ...extra });
const answer = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const lines = () => screen.getAllByTestId('message-about').map((e) => e.textContent);
let stored; let message; let sent;

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('compose:designSession:', JSON.stringify({ scope: 'feature', featureCode: 'RD-4' }));
  globalThis.EventSource = class { addEventListener() {} close() {} };
  Element.prototype.scrollIntoView = () => {};
  stored = session({ startedFrom: { record: 'fedcba9876543210', work } });
  sent = null;
  wsFetch.mockImplementation(async (url, opts) => {
    if (url.includes('/design/earlier')) return answer({ designs: [] });
    if (url.includes('/design/message')) { sent = JSON.parse(opts.body); return message(); }
    return answer({ session: stored });
  });
});
afterEach(() => { cleanup(); useDesignStore.getState().disconnectSSE(); useDesignStore.getState().reset(); });

test('each message names its author and the version it was about, an old one says unknown', async () => {
  render(<DesignView />);
  await screen.findByText('We rate papers');
  expect(lines()).toEqual(['author unknown · design version unknown', 'dana · design version 1', 'claude (agent) · design version 1']);
  expect(screen.getAllByTestId('message-about')[1].title).toBe('About RD-4, design version 1, project version abcdef0');
  expect(screen.getByTestId('design-started').textContent).toBe('started from the record of RD-4, version fedcba, and project version abcdef0');
});

test('a sent message gets its author from the server, and says "sending" until then', async () => {
  let release;
  const saved = { role: 'human', type: 'text', content: 'Four levels', ...marks('person', 'dana', 1) };
  message = () => new Promise((r) => { release = () => r(answer({ session: session({ messages: [...stored.messages, saved] }) })); });
  render(<DesignView />);
  await screen.findByText('We rate papers');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Four levels' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  await waitFor(() => expect(lines()[3]).toBe('sending'));
  expect([sent.designId, sent.designVersion]).toEqual(['d1', 1]);
  release();
  await waitFor(() => expect(lines()[3]).toBe('dana · design version 1'));
});

test('a message made on an older version is refused in words, the design is shown as it is now and the text comes back', async () => {
  const later = session({ decisions: [{ question: 'Q', selectedOption: { id: 'A' }, superseded: false }], messages: [...stored.messages, { ...asked, content: 'Decided elsewhere' }] });
  message = () => { stored = later; return answer({ error: 'This design has changed. Nothing was saved.', code: 'DESIGN_CHANGED' }, 409); };
  render(<DesignView />);
  await screen.findByText('We rate papers');
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'My long text' } });
  fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
  expect(await screen.findByText(/has changed. Nothing was saved/)).toBeTruthy();
  expect(await screen.findByText('Decided elsewhere')).toBeTruthy();
  await waitFor(() => expect(screen.getByRole('textbox').value).toBe('My long text'));
  expect(lines()).toHaveLength(4);
});
